import { getTranslations } from "next-intl/server";
import { alert } from "@/components/ui/styles";
import { SyncButton } from "@/features/settings/components/sync-button";

/** Tells a signed-in listener that the last sync failed, with a retry. */
export async function SyncNotice() {
  const t = await getTranslations("shell");
  return (
    <div role="alert" className={`${alert.base} ${alert.tone.danger} flex-wrap justify-between`}>
      <div className="flex max-w-[70ch] flex-col gap-1">
        <b>{t("syncFailedTitle")}</b>
        <span>{t("syncFailedBody")}</span>
      </div>
      <SyncButton />
    </div>
  );
}
