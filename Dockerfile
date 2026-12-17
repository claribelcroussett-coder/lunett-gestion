# Lunett Gestión: imagen para desplegar en un alojamiento con disco persistente (Railway, Render, Fly.io…)

# --- Etapa 1: dependencias, compilación de la interfaz y comprobación de tipos ---
FROM node:22-bookworm-slim AS build
WORKDIR /app
# better-sqlite3 (la base de datos) trae binarios ya compilados (prebuilds/linux-x64.node), pero
# como incluye binding.gyp, npm intenta recompilarlo con node-gyp, y la imagen "slim" no trae
# Python ni compilador: "RUN npm ci" fallaba con "gyp ERR! find Python".
# Se instala sin scripts y solo se ejecuta el de esbuild (lo necesita Vite para compilar la interfaz).
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && npm rebuild esbuild
COPY . .
RUN npm run build && npx tsc -p tsconfig.json --noEmit
# Deja solo las dependencias de producción, ya compiladas, para copiarlas a la imagen final.
RUN npm prune --omit=dev && npm cache clean --force

# --- Etapa 2: imagen final, sin compiladores ---
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/src ./src
COPY --from=build /app/tsconfig.json ./
COPY docker-entrypoint.sh /usr/local/bin/lunett-entrypoint
RUN mkdir -p /data && chown -R node:node /data && chmod 755 /usr/local/bin/lunett-entrypoint \
 && node -e "new (require('better-sqlite3'))(':memory:').prepare('select 1').get()" \
 && node -e "require('sharp')({create:{width:8,height:8,channels:3,background:'#fff'}}).webp().toBuffer().then(()=>console.log('sharp ok'))"
# Arranca como root solo para ajustar el disco montado; la aplicación corre como "node".
# Los datos (base de datos, facturas, fotos) viven en /data: monte ahí un volumen persistente.
# (Sin instrucción VOLUME: Railway la rechaza; el disco se crea en el panel del alojamiento.)
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/local/bin/lunett-entrypoint"]
CMD ["npx", "tsx", "src/server/index.ts"]
