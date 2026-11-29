import { App } from 'aws-cdk-lib';
import { FoundationStack } from '../lib/foundation-stack.js';
import { parseStage, stackName } from '../lib/stage.js';

const app = new App();
const stage = parseStage(app.node.tryGetContext('stage'));

new FoundationStack(app, 'Foundation', { stage, stackName: stackName(stage) });
