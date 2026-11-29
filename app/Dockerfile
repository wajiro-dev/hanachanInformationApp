# syntax=docker/dockerfile:1
# Build context is the repository root: docker build -f app/Dockerfile .
FROM public.ecr.aws/docker/library/node:24-slim AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY app/package.json app/package.json
COPY infra/package.json infra/package.json
RUN npm ci
COPY tsconfig.base.json ./
COPY app app
RUN npm run build -w app

FROM public.ecr.aws/docker/library/node:24-slim AS runtime
COPY --from=public.ecr.aws/awsguru/aws-lambda-adapter:1.1.0 /lambda-adapter /opt/extensions/lambda-adapter
WORKDIR /repo
ENV NODE_ENV=production \
    PORT=8080 \
    AWS_LWA_READINESS_CHECK_PATH=/healthz
COPY package.json package-lock.json ./
COPY app/package.json app/package.json
COPY infra/package.json infra/package.json
RUN npm ci -w app --omit=dev && npm cache clean --force
COPY --from=build /repo/app/dist app/dist
WORKDIR /repo/app
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]
