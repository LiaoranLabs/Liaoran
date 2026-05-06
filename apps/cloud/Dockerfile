FROM node:22-alpine

WORKDIR /app

COPY container/package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY container/server.mjs ./

ENV PORT=8080
EXPOSE 8080

CMD ["node", "server.mjs"]
