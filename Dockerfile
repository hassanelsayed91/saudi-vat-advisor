# Saudi VAT Advisor — production image (zero npm dependencies)
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    VAT_DATA_DIR=/data \
    TRUST_PROXY=1

WORKDIR /app

# Only what the runtime needs (no tests, no local data, no backups)
COPY package.json ./
COPY server ./server
COPY views ./views
COPY assets ./assets
COPY manifest.webmanifest robots.txt ./

# Persistent storage for db.json (mount a volume here)
RUN mkdir -p /data && chown -R node:node /app /data

USER node
EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=4s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/server.js"]
