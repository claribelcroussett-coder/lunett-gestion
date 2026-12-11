# Lunett Gestión: imagen para desplegar en un alojamiento con disco persistente (Railway, Render, Fly.io…)
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npx tsc -p tsconfig.json --noEmit

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY src ./src
COPY tsconfig.json ./
COPY docker-entrypoint.sh /usr/local/bin/lunett-entrypoint
RUN mkdir -p /data && chown -R node:node /data && chmod 755 /usr/local/bin/lunett-entrypoint
# Arranca como root solo para ajustar el disco montado; la aplicación corre como "node".
# Los datos (base de datos, facturas, fotos) viven en /data: monte ahí un volumen persistente.
# (Sin instrucción VOLUME: Railway la rechaza; el disco se crea en el panel del alojamiento.)
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/local/bin/lunett-entrypoint"]
CMD ["npx", "tsx", "src/server/index.ts"]
