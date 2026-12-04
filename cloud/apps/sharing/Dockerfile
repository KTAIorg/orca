FROM node:24.22.2-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS build
WORKDIR /app
ENV PATH="/opt/pnpm/node_modules/.bin:$PATH"
COPY cloud/package.json ./cloud/package.json
RUN npm install --prefix /opt/pnpm --ignore-scripts --no-audit --no-fund "$(node -p 'require("./cloud/package.json").packageManager.split("+")[0]')" \
  && npm audit signatures --prefix /opt/pnpm
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY src ./src
COPY config ./config
COPY native ./native
COPY cloud ./cloud
RUN cd cloud && pnpm install --filter @orca-cloud/sharing... --frozen-lockfile --ignore-scripts && pnpm --filter @orca-cloud/sharing build
RUN cd cloud && pnpm --filter @orca-cloud/sharing deploy --prod /out

FROM node:24.22.2-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85
ENV NODE_ENV=production \
    ORCA_SHARE_HOST=0.0.0.0 \
    ORCA_SHARE_PORT=8790 \
    ORCA_SHARE_METRICS_PORT=9091
WORKDIR /out
COPY --from=build /out /out
USER node
EXPOSE 8790 9091
CMD ["node", "dist/cloud/apps/sharing/src/index.js"]
