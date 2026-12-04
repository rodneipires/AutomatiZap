'use client';

import { useMemo, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  TEMPLATE_LANGUAGES,
  getTemplateLanguageName,
} from '@/lib/whatsapp/template-languages';

/**
 * Searchable language picker for the template form — mirrors Meta's
 * own "Selecione o idioma" combobox in WhatsApp Manager rather than
 * the free-text + native <datalist> this replaced, which only ever
 * suggested whatever partially matched the code already typed (e.g.
 * "en_US"), making it look like nothing else — pt_BR included — was
 * selectable.
 */
export function TemplateLanguageSelect({
  value,
  onChange,
  disabled,
  placeholder,
  searchPlaceholder,
  noMatches,
}: {
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  placeholder: string;
  searchPlaceholder: string;
  noMatches: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return TEMPLATE_LANGUAGES;
    return TEMPLATE_LANGUAGES.filter(
      (lang) =>
        lang.name.toLowerCase().includes(q) || lang.code.toLowerCase().includes(q),
    );
  }, [query]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            className="w-full justify-between bg-muted border-border font-normal disabled:cursor-not-allowed disabled:opacity-60"
          />
        }
      >
        <span className={cn('truncate', !value && 'text-muted-foreground')}>
          {value ? getTemplateLanguageName(value) : placeholder}
        </span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <div className="border-b border-border p-2">
          <Input
            autoFocus
            placeholder={searchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-8 bg-muted border-border text-foreground placeholder:text-muted-foreground"
          />
        </div>
        <div className="max-h-64 overflow-y-auto py-1">
          {filtered.length === 0 ? (
            <p className="px-3 py-4 text-center text-sm text-muted-foreground">
              {noMatches}
            </p>
          ) : (
            filtered.map((lang) => (
              <button
                key={lang.code}
                type="button"
                onClick={() => {
                  onChange(lang.code);
                  setOpen(false);
                  setQuery('');
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted/50"
              >
                <Check
                  className={cn(
                    'size-3.5 shrink-0',
                    lang.code === value ? 'opacity-100' : 'opacity-0',
                  )}
                />
                <span className="text-popover-foreground">{lang.name}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                  {lang.code}
                </span>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
