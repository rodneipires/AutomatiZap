// ViaCEP — free, public, no-auth-required Brazilian postal-code
// lookup (viacep.com.br). Called directly from the browser (it
// supports CORS for exactly this use case), not proxied through our
// own API — there's nothing sensitive in a CEP lookup.

export interface ViaCepResult {
  logradouro: string;
  bairro: string;
  localidade: string;
  uf: string;
}

/** `null` means "not found" or the lookup failed — callers should leave whatever the user already typed untouched. */
export async function lookupCep(cep: string): Promise<ViaCepResult | null> {
  const digits = cep.replace(/\D/g, "");
  if (digits.length !== 8) return null;

  try {
    const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
    if (!res.ok) return null;
    const data = await res.json();
    if (data.erro) return null;
    return {
      logradouro: data.logradouro ?? "",
      bairro: data.bairro ?? "",
      localidade: data.localidade ?? "",
      uf: data.uf ?? "",
    };
  } catch {
    return null;
  }
}
