import { app, dialog, net, Notification, shell } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { createLogger } from "./logger";
import { createUpdateCheck } from "./update-check";

const log = createLogger("Updates");

export function setupUpdateNotifications(): ((manual?: boolean) => Promise<void>) | undefined {
  if (process.env.SKILL_RECORDER_DISABLE_UPDATE_CHECK === "1") return undefined;

  const userData = app.getPath("userData");
  const stateFile = join(userData, "last-notified-release");
  const instructions = app.isPackaged
    ? "If a binary is published for your platform, verify its published SHA-256 and use it with the companion compliance archive. Otherwise, see the source-install instructions."
    : "Follow the release's source-install instructions. Verify the installer SHA-256 and pin the full release commit SHA.";
  const openRelease = (url: string) => shell.openExternal(url).catch((error) => log.warn("Could not open release notes:", error));
  let notification: Notification | undefined;

  return createUpdateCheck({
    disabled: false,
    version: app.getVersion(),
    fetchRelease: (input, init) => net.fetch(input, init),
    async readNotifiedVersion() {
      try {
        return (await readFile(stateFile, "utf8")).trim();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") log.warn("Could not read update state:", error);
        return undefined;
      }
    },
    async writeNotifiedVersion(version) {
      await mkdir(userData, { recursive: true });
      await writeFile(stateFile, version, "utf8");
    },
    async notify(update, manual) {
      const title = `Skill Recorder ${update.version} is available`;
      if (manual || !Notification.isSupported()) {
        const { response } = await dialog.showMessageBox({
          type: "info",
          message: title,
          detail: instructions,
          buttons: ["Release notes", "Close"],
          cancelId: 1,
        });
        if (response === 0) await openRelease(update.url);
        return;
      }

      const current = new Notification({ title, body: `${instructions} Select to open the release notes.` });
      notification = current;
      current.once("click", () => void openRelease(update.url));
      current.once("close", () => {
        if (notification === current) notification = undefined;
      });
      current.show();
    },
    async upToDate() {
      await dialog.showMessageBox({ type: "info", message: "Skill Recorder is up to date." });
    },
    warn: (error) => log.warn("Update check failed:", error),
  });
}
