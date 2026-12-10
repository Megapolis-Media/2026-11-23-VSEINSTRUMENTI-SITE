FROM node:24-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production \
    VI_HOST=0.0.0.0 \
    PORT=3026 \
    VI_DATA_DIR=/app/data

COPY package.json pnpm-lock.yaml ./
RUN corepack enable && pnpm install --prod --frozen-lockfile --ignore-scripts
COPY scripts/dev.mjs ./scripts/
COPY server/ ./server/
COPY public/ ./public/
RUN install -d -o node -g node /app/data

USER node
EXPOSE 3026

CMD ["node", "scripts/dev.mjs"]
