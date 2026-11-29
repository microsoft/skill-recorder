const RELEASE_API = "https://api.github.com/repos/microsoft/skill-recorder/releases/latest";
const RELEASE_PAGE = "https://github.com/microsoft/skill-recorder/releases/tag/";
const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export interface ReleaseUpdate {
  version: string;
  url: string;
}

function versionParts(version: string): bigint[] | undefined {
  const match = STABLE_VERSION.exec(version);
  return match?.[0] === version ? match.slice(1).map((part) => BigInt(part)) : undefined;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const left = versionParts(candidate);
  const right = versionParts(current);
  if (!left || !right) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return left[i] > right[i];
  }
  return false;
}

export function getReleaseUpdate(payload: unknown, currentVersion: string): ReleaseUpdate | undefined {
  if (!payload || typeof payload !== "object") throw new Error("Invalid release response");
  const { draft, prerelease, tag_name: tag } = payload as Record<string, unknown>;
  if (draft === true || prerelease === true) return undefined;
  if (draft !== false || prerelease !== false || typeof tag !== "string" || !tag.startsWith("v")) {
    throw new Error("Invalid release response");
  }
  const version = tag.slice(1);
  if (!versionParts(version)) throw new Error("Invalid stable release tag");
  return isNewerVersion(version, currentVersion) ? { version, url: RELEASE_PAGE + tag } : undefined;
}

interface UpdateCheckOptions {
  disabled: boolean;
  version: string;
  fetchRelease: (url: string, init: RequestInit) => Promise<Response>;
  readNotifiedVersion: () => Promise<string | undefined>;
  writeNotifiedVersion: (version: string) => Promise<void>;
  notify: (update: ReleaseUpdate, manual: boolean) => void | Promise<void>;
  upToDate: () => void | Promise<void>;
  warn: (error: unknown) => void;
}

export function createUpdateCheck(options: UpdateCheckOptions): (manual?: boolean) => Promise<void> {
  let pending: Promise<void> | undefined;
  let manualRequested = false;
  let notifiedVersion: string | undefined;

  async function run() {
    try {
      if (!versionParts(options.version)) throw new Error("Invalid installed stable version");
      const response = await options.fetchRelease(RELEASE_API, {
        headers: { Accept: "application/vnd.github+json" },
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) throw new Error(`Release check returned HTTP ${response.status}`);
      const update = getReleaseUpdate(await response.json(), options.version);
      if (!update) {
        if (manualRequested) await options.upToDate();
        return;
      }

      const previous = notifiedVersion ?? await options.readNotifiedVersion();
      const seen = previous !== undefined && versionParts(previous) && !isNewerVersion(update.version, previous);
      if (manualRequested || !seen) {
        await options.notify(update, manualRequested);
        if (!seen) {
          notifiedVersion = update.version;
          await options.writeNotifiedVersion(update.version);
        }
      }
    } catch (error) {
      options.warn(error);
    }
  }

  return (manual = false) => {
    if (options.disabled) return Promise.resolve();
    manualRequested ||= manual;
    return pending ??= run().finally(() => {
      pending = undefined;
      manualRequested = false;
    });
  };
}
