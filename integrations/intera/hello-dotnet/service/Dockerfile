# syntax=docker/dockerfile:1

# Build stage: runs on the build machine's architecture and cross-publishes
# for the target one, so multi-platform builds do not need emulation.
FROM --platform=$BUILDPLATFORM mcr.microsoft.com/dotnet/sdk:11.0@sha256:d50f6bd1a60bcc7a16eb0ea542e5663a7ddba5308a35f106c53e5c4465873831 AS build
ARG TARGETARCH
WORKDIR /src
COPY HelloDotnet.csproj ./
RUN dotnet restore -a "$TARGETARCH"
COPY . ./
RUN dotnet publish -c Release -a "$TARGETARCH" --no-restore -o /app

# Runtime stage: ASP.NET runtime only, no SDK, runs as a non-root user.
FROM mcr.microsoft.com/dotnet/aspnet:11.0@sha256:7307feb1b08419ff3d001b9f0280fbc090f5ec31f8de3caddac5b460e9e284a9 AS runtime
WORKDIR /app
COPY --from=build /app ./
ENV ASPNETCORE_HTTP_PORTS=8080 \
    DOTNET_NOLOGO=1
EXPOSE 8080
# The base image ships the unprivileged "app" user (UID 1654).
USER $APP_UID
ENTRYPOINT ["dotnet", "HelloDotnet.dll"]
