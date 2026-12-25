# Container for hosting the static app (for example on Cloud Run).
# No npm install: the app has no runtime dependencies.
FROM node:22-slim
WORKDIR /app
COPY package.json index.html style.css ./
COPY js ./js
COPY data ./data
COPY models ./models
COPY vendor ./vendor
COPY scripts/serve.mjs ./scripts/serve.mjs
ENV HOST=0.0.0.0 NODE_ENV=production
USER node
CMD ["node", "scripts/serve.mjs"]
