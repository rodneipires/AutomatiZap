"use client";

import { Copy, ExternalLink, FileText, Phone, Reply } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TemplateDisplaySnapshot } from "@/types";

/**
 * Read-only render of a sent WhatsApp template — header (text or
 * media), body, footer, and every button with a type-appropriate
 * icon — so the inbox bubble shows what the customer actually
 * received, not just the body. Buttons are inert here (same
 * convention as `InteractivePreview`): the customer taps them on
 * their own phone, this is purely a display of what was sent.
 */
export function TemplatePreview({
  snapshot,
  bodyText,
}: {
  snapshot: TemplateDisplaySnapshot;
  bodyText?: string;
}) {
  const t = useTranslations("Inbox.bubble");
  const { header, footer, buttons } = snapshot;

  return (
    <div className="w-full max-w-[280px] overflow-hidden rounded-lg bg-card text-foreground shadow-sm ring-1 ring-border">
      {header?.type === "image" && header.mediaUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={header.mediaUrl}
          alt={t("templateHeaderImageAlt")}
          className="max-h-48 w-full object-cover"
        />
      )}
      {header?.type === "video" && header.mediaUrl && (
        <video src={header.mediaUrl} controls className="max-h-48 w-full" />
      )}
      {header?.type === "document" && (
        <a
          href={header.mediaUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm hover:bg-muted/50"
        >
          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{header.filename || t("document")}</span>
        </a>
      )}

      <div className="px-3 py-2">
        {header?.type === "text" && (
          <p className="mb-1 break-words text-sm font-semibold">{header.text}</p>
        )}
        {bodyText && (
          <p className="whitespace-pre-wrap break-words text-sm">{bodyText}</p>
        )}
        {footer && (
          <p className="mt-1 break-words text-[11px] text-muted-foreground">{footer}</p>
        )}
      </div>

      {buttons && buttons.length > 0 && (
        <div className="flex flex-col border-t border-border">
          {buttons.map((button, i) => (
            <button
              key={i}
              type="button"
              disabled
              className="flex items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary first:border-t-0 disabled:opacity-100"
            >
              {button.type === "URL" && <ExternalLink className="h-3.5 w-3.5" />}
              {button.type === "PHONE_NUMBER" && <Phone className="h-3.5 w-3.5" />}
              {button.type === "COPY_CODE" && <Copy className="h-3.5 w-3.5" />}
              {button.type === "QUICK_REPLY" && <Reply className="h-3.5 w-3.5" />}
              <span className="truncate">{button.text}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
