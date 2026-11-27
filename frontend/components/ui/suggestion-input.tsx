'use client';

import { useId, useMemo, useState } from 'react';
import clsx from 'clsx';
import { fuzzyScore } from '@/lib/fuzzy-match';

/**
 * Sugestões para um texto digitado, das mais parecidas para as menos: começo
 * do texto, depois começo de alguma palavra, depois qualquer trecho. Ignora
 * acento e caixa. Dentro de cada grupo mantém a ordem recebida (a lista já vem
 * dos mais usados para os menos usados).
 */
export function filtrarSugestoes(opcoes: string[], termo: string, limite = 8): string[] {
  if (!termo.trim()) return [];
  return opcoes
    .map((opcao, indice) => ({ opcao, indice, nota: fuzzyScore(termo, [opcao]) }))
    // A nota 100 é o mesmo texto ignorando acento/caixa: só some se já estiver
    // escrito igualzinho; senão continua aparecendo para padronizar a grafia.
    .filter(({ opcao, nota }) => nota > 0 && opcao !== termo)
    .sort((a, b) => b.nota - a.nota || a.indice - b.indice)
    .slice(0, limite)
    .map(({ opcao }) => opcao);
}

/**
 * Campo de texto livre que sugere valores já cadastrados enquanto se digita
 * (ex.: marca e modelo do veículo). Escolher uma sugestão é opcional: o que
 * for digitado continua valendo.
 */
export function SuggestionInput({
  value,
  onChange,
  options,
  className,
  placeholder,
  ariaLabel,
  disabled,
}: {
  value: string;
  onChange: (valor: string) => void;
  options: string[];
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(-1);
  const listaId = useId();
  const sugestoes = useMemo(() => filtrarSugestoes(options, value), [options, value]);
  const mostrar = aberto && !disabled && sugestoes.length > 0;

  function escolher(valor: string) {
    onChange(valor);
    setAberto(false);
    setAtivo(-1);
  }

  return (
    <div className="relative">
      <input
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={mostrar}
        aria-controls={listaId}
        aria-activedescendant={mostrar && ativo >= 0 ? `${listaId}-${ativo}` : undefined}
        aria-label={ariaLabel}
        className={className}
        placeholder={placeholder}
        disabled={disabled}
        value={value}
        onChange={(e) => { onChange(e.target.value); setAberto(true); setAtivo(-1); }}
        onFocus={() => setAberto(true)}
        onBlur={() => { setAberto(false); setAtivo(-1); }}
        onKeyDown={(e) => {
          if (!mostrar) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setAtivo((i) => (i + 1) % sugestoes.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setAtivo((i) => (i <= 0 ? sugestoes.length - 1 : i - 1));
          } else if (e.key === 'Enter' && ativo >= 0) {
            e.preventDefault();
            escolher(sugestoes[ativo]);
          } else if (e.key === 'Escape') {
            setAberto(false);
          }
        }}
      />
      {mostrar && (
        <ul
          id={listaId}
          role="listbox"
          className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-xl border border-slate-200 bg-white py-1 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          {sugestoes.map((sugestao, i) => (
            <li
              key={sugestao}
              id={`${listaId}-${i}`}
              role="option"
              aria-selected={i === ativo}
              // mousedown (e não click) para escolher antes do blur fechar a lista.
              onMouseDown={(e) => { e.preventDefault(); escolher(sugestao); }}
              className={clsx(
                'cursor-pointer px-3.5 py-2 text-slate-700 dark:text-slate-200',
                i === ativo ? 'bg-brand-50 dark:bg-brand-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800',
              )}
            >
              {sugestao}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
