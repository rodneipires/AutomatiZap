import type { useTranslations } from "next-intl";
import { ContactTagApiError } from "@/lib/contacts/tag-api";

/**
 * Translates a tag add/remove failure by its stable `code`; anything
 * else (network failure, an uncoded error) falls back to the generic
 * update-failed toast. Shared by every surface that lets a user
 * toggle a contact's tags (Contacts page detail sheet, Inbox contact
 * sidebar) — the translator's namespace just needs the same key names
 * (`tagOwnershipCheckFailed`, `tagContactNotFound`, `tagNotFound`,
 * `tagAddFailed`, `tagRemoveFailed`, `toastUpdateFailed`).
 */
export function tagErrorMessage(
  error: unknown,
  t: ReturnType<typeof useTranslations>,
): string {
  if (error instanceof ContactTagApiError && error.code) {
    switch (error.code) {
      case "ownership_check_failed":
        return t("tagOwnershipCheckFailed");
      case "contact_not_found":
        return t("tagContactNotFound");
      case "tag_not_found":
        return t("tagNotFound");
      case "add_failed":
        return t("tagAddFailed", { detail: error.detail ?? error.message });
      case "remove_failed":
        return t("tagRemoveFailed", { detail: error.detail ?? error.message });
    }
  }
  return t("toastUpdateFailed");
}
