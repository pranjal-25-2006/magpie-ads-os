FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev && mkdir -p data && chown node:node data
ENV NODE_ENV=production DATABASE_PATH=/app/data/magpie.db
USER node
VOLUME /app/data
EXPOSE 8787
CMD ["node", "--import", "tsx", "server/index.ts"]
