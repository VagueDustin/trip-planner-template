FROM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && node scripts/build-server.mjs

# The runtime has no node_modules: the server is one bundle (dist-server/).
FROM node:26-slim
WORKDIR /app
COPY --from=build /app/dist-server ./server/
COPY --from=build /app/dist ./site
RUN mkdir /data && chown node:node /data
USER node
# Booking codes are optional: mount a private.json (see server/private.example.json) at /data/private.json.
ENV ROOT=/app/site DATA=/data PRIVATE=/data/private.json PORT=8080 NODE_ENV=production
VOLUME /data
EXPOSE 8080
CMD ["node", "server/server.mjs"]
