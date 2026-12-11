FROM node:20-alpine

ARG NEXUS_CANON_RELEASE
ENV NODE_ENV=production
ENV NEXUS_CANON_PATH=/nexus-canon
ENV NEXUS_CANON_RELEASE=${NEXUS_CANON_RELEASE}

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY migrations ./migrations
COPY scripts ./scripts
COPY canon /nexus-canon

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]
