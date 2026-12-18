FROM node:26.14.0-alpine
WORKDIR /app
COPY package*.json .
RUN npm ci --omit=dev
COPY . .
ENV DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 3210
CMD ["node", "src/index.js"]
