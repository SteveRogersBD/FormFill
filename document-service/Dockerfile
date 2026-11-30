FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY document-service/package.json document-service/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src/profile.ts src/resumeDocument.ts ./src/
COPY document-service ./document-service/
USER node
EXPOSE 8080
CMD ["node", "document-service/main.mjs"]
