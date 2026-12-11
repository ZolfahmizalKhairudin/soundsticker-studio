FROM node:22-bookworm-slim

# FFmpeg/FFprobe for video -> sticker conversion
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production \
    DATA_DIR=/var/data
EXPOSE 10000
CMD ["node", "server.js"]
