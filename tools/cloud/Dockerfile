FROM node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
# Skip development Git hooks; pinned native runtime packages are checked in the Linux smoke gate.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
ENV NODE_ENV=production
WORKDIR /app
COPY --from=dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node src/ ./src/
COPY --chown=node:node tools/ ./tools/
COPY --chown=node:node assets/data/ ./assets/data/
COPY --chown=node:node assets/protected/ ./assets/protected/
COPY --chown=node:node ["assets/terrain/3d Assets/OBJ/", "./assets/terrain/3d Assets/OBJ/"]
COPY --chown=node:node ["assets/terrain/3d Assets/Textures/", "./assets/terrain/3d Assets/Textures/"]
COPY --chown=node:node ["assets/terrain/3d Assets/License_Pro.txt", "./assets/terrain/3d Assets/License_Pro.txt"]
COPY --chown=node:node assets/terrain/representatives/cave-cc0/ ./assets/terrain/representatives/cave-cc0/
COPY --chown=node:node assets/terrain/representatives/chest-cc0/ ./assets/terrain/representatives/chest-cc0/
COPY --chown=node:node assets/terrain/representatives/dungeon/ ./assets/terrain/representatives/dungeon/
COPY --chown=node:node assets/terrain/representatives/fungal/ ./assets/terrain/representatives/fungal/
COPY --chown=node:node assets/terrain/representatives/village/ ./assets/terrain/representatives/village/
COPY --chown=node:node assets/Items/d20-gold.glb ./assets/Items/d20-gold.glb
COPY --chown=node:node assets/Items/player-dice-set/player-dice-set.glb ./assets/Items/player-dice-set/player-dice-set.glb
COPY --chown=node:node assets/Items/player-dice-set/NOTICE.txt ./assets/Items/player-dice-set/NOTICE.txt
RUN node -e "const fs=require('node:fs/promises'),path=require('node:path'),{isProtectedAssetFile}=require('./tools/public-files.js'); (async()=>{const files=await fs.readdir('assets/protected',{withFileTypes:true}); if(!files.length)throw Error('Missing encrypted scenery'); for(const file of files){const name=path.join('assets/protected',file.name); if(!file.isFile()||!/^[a-z0-9][a-z0-9-]{0,79}\\.ttasset$/.test(file.name)||!await isProtectedAssetFile(name,(await fs.stat(name)).size))throw Error('Invalid encrypted scenery');}})().catch(error=>{console.error(error.message);process.exitCode=1;});"
USER node
EXPOSE 8080
CMD ["node", "tools/cloud/production-host.js"]
