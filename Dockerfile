FROM node:24.17.0-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build && npm prune --omit=dev
CMD ["npm", "run", "start"]
