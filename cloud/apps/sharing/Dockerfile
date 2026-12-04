FROM node:24-slim AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY src ./src
COPY cloud ./cloud
RUN corepack enable && pnpm install --frozen-lockfile
RUN cd cloud && pnpm install --frozen-lockfile && pnpm --filter @orca-cloud/sharing build
RUN cd cloud && pnpm --filter @orca-cloud/sharing deploy --prod /out

FROM node:24-slim
ENV NODE_ENV=production \
    ORCA_SHARE_HOST=0.0.0.0 \
    ORCA_SHARE_PORT=8790 \
    ORCA_SHARE_METRICS_PORT=9091
WORKDIR /out
COPY --from=build /out /out
USER node
EXPOSE 8790 9091
CMD ["node", "cloud/apps/sharing/dist/cloud/apps/sharing/src/index.js"]
