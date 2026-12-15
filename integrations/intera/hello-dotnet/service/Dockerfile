# syntax=docker/dockerfile:1

# Build stage: runs on the build machine's architecture and cross-publishes
# for the target one, so multi-platform builds do not need emulation.
FROM --platform=$BUILDPLATFORM mcr.microsoft.com/dotnet/sdk:11.0@sha256:2a660309f71c98a08ed4f643fa97af262918c1ceb692121c05b08ad9b5e36e01 AS build
ARG TARGETARCH
WORKDIR /src
COPY HelloDotnet.csproj ./
RUN dotnet restore -a "$TARGETARCH"
COPY . ./
RUN dotnet publish -c Release -a "$TARGETARCH" --no-restore -o /app

# Runtime stage: ASP.NET runtime only, no SDK, runs as a non-root user.
FROM mcr.microsoft.com/dotnet/aspnet:11.0@sha256:5cc5fe85eb117efd296c76547c44d24ff2aea1e90000a881f0a1c15748efda60 AS runtime
WORKDIR /app
COPY --from=build /app ./
ENV ASPNETCORE_HTTP_PORTS=8080 \
    DOTNET_NOLOGO=1
EXPOSE 8080
# The base image ships the unprivileged "app" user (UID 1654).
USER $APP_UID
ENTRYPOINT ["dotnet", "HelloDotnet.dll"]
