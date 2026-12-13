import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  type DynamoDBDocumentClient,
} from '@aws-sdk/lib-dynamodb';

export type Row = Record<string, unknown>;
type Names = Record<string, string> | undefined;
type Values = Record<string, unknown> | undefined;

const resolveName = (token: string, names: Names): string => names?.[token] ?? token;

function evalCondition(
  expression: string | undefined,
  row: Row | undefined,
  names: Names,
  values: Values,
): boolean {
  if (expression === undefined) return true;
  const tokens =
    expression.match(/attribute_(?:not_)?exists\([^)]+\)|<>|<=|>=|=|\(|\)|AND|OR|[#:\w]+/g) ?? [];
  let position = 0;
  const peek = () => tokens[position];
  const next = () => tokens[position++];

  function parseOr(): boolean {
    let result = parseAnd();
    while (peek() === 'OR') {
      next();
      const right = parseAnd();
      result = result || right;
    }
    return result;
  }
  function parseAnd(): boolean {
    let result = parsePrimary();
    while (peek() === 'AND') {
      next();
      const right = parsePrimary();
      result = result && right;
    }
    return result;
  }
  function parsePrimary(): boolean {
    const token = next();
    if (token === '(') {
      const inner = parseOr();
      next();
      return inner;
    }
    if (token === undefined) throw new Error('unexpected end');
    const fn = /^attribute_(not_)?exists\(([^)]+)\)$/.exec(token);
    if (fn) {
      const exists = row !== undefined && row[resolveName(fn[2]!.trim(), names)] !== undefined;
      return fn[1] ? !exists : exists;
    }
    const operator = next();
    const right = next();
    if (operator === undefined || right === undefined) throw new Error('bad comparison');
    const left = row?.[resolveName(token, names)];
    const expected = values?.[right];
    switch (operator) {
      case '=':
        return left === expected;
      case '<>':
        return left !== expected;
      case '<=':
        return left !== undefined && String(left) <= String(expected);
      default:
        throw new Error(`unsupported operator ${operator}`);
    }
  }
  return parseOr();
}

function applyUpdate(row: Row, expression: string, names: Names, values: Values): void {
  const [setPart, removePart] = expression.split(/\sREMOVE\s/);
  if (setPart?.startsWith('SET ')) {
    for (const assignment of setPart.slice(4).split(/,\s*(?![^()]*\))/)) {
      const [left, right] = assignment.split(/\s*=\s*/) as [string, string];
      const name = resolveName(left.trim(), names);
      const ine = /^if_not_exists\(([^,]+),\s*([^)]+)\)$/.exec(right.trim());
      if (ine) {
        if (row[resolveName(ine[1]!.trim(), names)] === undefined)
          row[name] = values?.[ine[2]!.trim()];
      } else row[name] = values?.[right.trim()];
    }
  }
  if (removePart !== undefined)
    for (const attribute of removePart.split(',')) delete row[resolveName(attribute.trim(), names)];
}

export interface FakeDynamo {
  readonly client: DynamoDBDocumentClient;
  readonly table: Map<string, Row>;
  readonly commands: unknown[];
}

const rowKey = (pk: unknown, sk: unknown): string => `${String(pk)}|${String(sk)}`;

export function createFakeDynamo(): FakeDynamo {
  const table = new Map<string, Row>();
  const commands: unknown[] = [];
  const conditionFailure = () =>
    new ConditionalCheckFailedException({ message: 'condition failed', $metadata: {} });

  const client = {
    send(command: unknown): Promise<unknown> {
      commands.push(command);
      if (command instanceof PutCommand) {
        const item = command.input.Item as Row;
        const key = rowKey(item.pk, item.sk);
        if (
          !evalCondition(
            command.input.ConditionExpression,
            table.get(key),
            command.input.ExpressionAttributeNames,
            command.input.ExpressionAttributeValues,
          )
        )
          return Promise.reject(conditionFailure());
        table.set(key, Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined)));
        return Promise.resolve({});
      }
      if (command instanceof GetCommand) {
        const key = command.input.Key as Row;
        const item = table.get(rowKey(key.pk, key.sk));
        return Promise.resolve({ Item: item === undefined ? undefined : { ...item } });
      }
      if (command instanceof UpdateCommand) {
        const key = command.input.Key as Row;
        const k = rowKey(key.pk, key.sk);
        const existing = table.get(k);
        const { ExpressionAttributeNames: names, ExpressionAttributeValues: values } =
          command.input;
        if (!evalCondition(command.input.ConditionExpression, existing, names, values))
          return Promise.reject(conditionFailure());
        const row: Row = existing === undefined ? { ...key } : { ...existing };
        applyUpdate(row, command.input.UpdateExpression ?? '', names, values);
        table.set(k, row);
        return Promise.resolve({ Attributes: { ...row } });
      }
      if (command instanceof QueryCommand) {
        const input = command.input;
        const values = input.ExpressionAttributeValues ?? {};
        let rows = [...table.values()];
        if (input.IndexName === 'pending-index')
          rows = rows.filter((row) => row.pendingKey === values[':pending']);
        else {
          rows = rows.filter((row) => row.pk === values[':pk']);
          const prefix = values[':prefix'];
          if (typeof prefix === 'string')
            rows = rows.filter((row) => String(row.sk).startsWith(prefix));
        }
        return Promise.resolve({ Items: rows.map((row) => ({ ...row })) });
      }
      return Promise.reject(new Error('unsupported command'));
    },
  } as unknown as DynamoDBDocumentClient;

  return { client, table, commands };
}
