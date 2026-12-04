/**
 * Brazilian input masks — pure, keystroke-safe formatters. Each one
 * strips everything down to digits first and rebuilds the mask from
 * scratch, so calling it on every `onChange` (with whatever partial
 * value the user has typed so far) is always safe — no incremental
 * state, no cursor-position bookkeeping.
 *
 * The masked (punctuated) string is what gets stored in component
 * state and displayed; call sites that need to send the value
 * elsewhere (e.g. to the Asaas API) strip punctuation again with
 * `.replace(/\D/g, '')` at that boundary — same as the checkout API
 * route already does.
 */

function onlyDigits(value: string): string {
  return value.replace(/\D/g, '');
}

/** (11) 3322-4455 for an 8-digit local number, (11) 96901-2799 for 9-digit mobile. */
export function maskPhone(value: string): string {
  const digits = onlyDigits(value).slice(0, 11);
  if (digits.length <= 10) {
    return digits.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2');
  }
  return digits.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2');
}

/** 999.999.999-99 while typing 11 or fewer digits, switches to 99.999.999/9999-99 (CNPJ) beyond that. */
export function maskCpfCnpj(value: string): string {
  const digits = onlyDigits(value).slice(0, 14);
  if (digits.length <= 11) {
    return digits
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  }
  return digits
    .replace(/(\d{2})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1/$2')
    .replace(/(\d{4})(\d{1,2})$/, '$1-$2');
}

/** 99999-999 */
export function maskCep(value: string): string {
  const digits = onlyDigits(value).slice(0, 8);
  return digits.replace(/(\d{5})(\d{1,3})$/, '$1-$2');
}

/** Digits only, capped at `max` — used for the address number field. */
export function maskDigitsOnly(value: string, max: number): string {
  return onlyDigits(value).slice(0, max);
}
