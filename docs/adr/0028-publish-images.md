# ADR 0028 — Publish images with each release

**Status** — Accepted  
**Date** — 2026-12-30

## Context

The installer built all images on the machine of the user ([ADR 0020](0020-self-hosted-on-one-linux-machine.md)). In CI, a first installation took almost three minutes, nearly all of it for the build, and so did each update. A build also needs about 5 GB for a few minutes. Since [ADR 0023](0023-update-from-the-dashboard.md), installations follow releases, so there is a moment at which images can be built once for everybody.

## Decision Drivers

- Install and update quickly, also on slow machines.
- No account and no extra step for the user.
- An installation must not depend on the images being there.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. Keep building on each machine | Everybody runs what they can read. Nothing to publish. | Slow, and needs much space for a short time. |
| 2. Keep the files of the build | Faster updates. | About 4.5 GB stay on the machine, and the first installation is as slow as before. |
| 3. Publish images on GitHub, and build if the download fails | Fast. Still works without the images. | The maintainer has to publish them, and users trust a build that they did not make. |

## Decision

Use option 3.

- `.github/workflows/publish-images.yml` runs when a release is published. It builds the images for x86_64 and aarch64, runs the smoke tests, and pushes them to the GitHub Container Registry.
- All images are in one package, `ghcr.io/pratanflow/slopslap`. The tag names the image, the version, and the processor, such as `api-0123456789ab-x86_64`. A new package is private, and only its owner can make it public, so one package needs this only once.
- The installer still downloads the source code first, and takes the version from it. It then downloads the images of exactly this version. If one is missing, it builds what is missing.
- After the download, an image has the same name as one that was built on the machine. The rest of the installation does not know the difference.

## Rationale

The slow part moves to a place where it runs once. The build stays as a way out, so a missing image costs time and nothing else.

## Consequences

- Whoever can publish a release, or push to the package, decides what runs on the machines of the users. The first was already the case. The images are not signed, and the installer does not check who built them.
- For some minutes after a release, its images are missing. Whoever installs in this time builds them.
- The images for aarch64 are built and smoke-tested, but no installation was tested there.
- The installer still needs the Buildx plugin and 10 GB of free space, because it may have to build.
- Images of old releases stay in the package until the maintainer deletes them.

## Revisit Conditions

Revisit if others may publish releases, because then the images need a signature that the installer checks. Revisit if nobody needs the build any more.

## References

- [GitHub Container Registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)
- [Visibility of packages](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)
