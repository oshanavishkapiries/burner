FROM node:24-bookworm AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg aria2 7zip fontconfig \
    && rm -rf /var/lib/apt/lists/* \
    && groupmod -n barner node && usermod -l barner -d /home/barner -m node \
    && mkdir -p /data && chown barner:barner /data
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/server/package.json ./apps/server/package.json
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/packages/shared ./packages/shared
COPY fonts/ /usr/share/fonts/barner/
COPY fonts.conf /etc/fonts/conf.d/65-barner.conf
RUN fc-cache -f
USER barner
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(async r=>{if(!r.ok || (await r.json()).status!=='ok')process.exitCode=1}).catch(()=>process.exitCode=1)"
CMD ["node", "apps/server/dist/index.js"]
