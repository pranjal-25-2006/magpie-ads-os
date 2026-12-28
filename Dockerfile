FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
# Pass DATABASE_URL (the Neon connection string) when you run the container.
ENV NODE_ENV=production
USER node
EXPOSE 8787
CMD ["node", "--import", "tsx", "server/index.ts"]
