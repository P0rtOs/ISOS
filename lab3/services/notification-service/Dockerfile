FROM node:24.22.1-alpine3.23
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY services/user-service/package.json services/user-service/package.json
COPY services/transaction-service/package.json services/transaction-service/package.json
COPY services/budget-service/package.json services/budget-service/package.json
COPY services/analytics-service/package.json services/analytics-service/package.json
COPY services/notification-service/package.json services/notification-service/package.json
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY shared ./shared
COPY services/notification-service/src ./services/notification-service/src
USER node
EXPOSE 3000
CMD ["node", "services/notification-service/src/index.mjs"]
