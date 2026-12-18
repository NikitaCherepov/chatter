FROM node:20-alpine

RUN apk add --no-cache docker-cli docker-cli-compose sqlite

WORKDIR /app

COPY chatter-manager/server.js ./server.js
COPY chatter-manager/control-socket.js ./control-socket.js
COPY chatter-manager/secret-rotation.js ./secret-rotation.js
COPY chatter-manager/secret-config.js ./secret-config.js
COPY chatter-manager/qdrant-backup.js ./qdrant-backup.js
COPY docker-compose.yml ./release/project/docker-compose.yml
COPY deploy ./release/project/deploy

ENV NODE_ENV=production
EXPOSE 8080

CMD ["node", "server.js"]
