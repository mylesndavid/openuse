FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src
ENV PORT=7171 HOST=0.0.0.0 DATA_DIR=/data
VOLUME /data
EXPOSE 7171
CMD ["node", "src/cli.js"]
