import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { SuggestionInput, filtrarSugestoes } from './suggestion-input';

describe('filtrarSugestoes', () => {
  const opcoes = ['XTZ 250 LANDER', 'FAZER 250', 'CG 160 TITAN', 'TITAN 150', 'CITROËN C3'];

  it('ordena: começo do texto, começo de palavra e depois qualquer trecho', () => {
    expect(filtrarSugestoes(opcoes, 'tit')).toEqual(['TITAN 150', 'CG 160 TITAN']);
    expect(filtrarSugestoes(opcoes, '250')).toEqual(['XTZ 250 LANDER', 'FAZER 250']);
    expect(filtrarSugestoes(opcoes, 'ande')).toEqual(['XTZ 250 LANDER']);
  });

  it('ignora acento e maiúsculas', () => {
    expect(filtrarSugestoes(opcoes, 'citroen')).toEqual(['CITROËN C3']);
  });

  it('não sugere nada com o campo vazio nem repete o que já está escrito igual', () => {
    expect(filtrarSugestoes(opcoes, '  ')).toEqual([]);
    expect(filtrarSugestoes(['YAMAHA'], 'YAMAHA')).toEqual([]);
    // Mesma palavra com outra grafia: continua sugerindo a grafia cadastrada.
    expect(filtrarSugestoes(['YAMAHA'], 'yamaha')).toEqual(['YAMAHA']);
  });

  it('respeita o limite', () => {
    expect(filtrarSugestoes(['A1', 'A2', 'A3'], 'a', 2)).toEqual(['A1', 'A2']);
  });
});

function Campo({ options }: { options: string[] }) {
  const [valor, setValor] = useState('');
  return <SuggestionInput ariaLabel="Marca" value={valor} onChange={setValor} options={options} />;
}

describe('SuggestionInput', () => {
  it('mostra as sugestões ao digitar uma letra e preenche ao clicar', async () => {
    const user = userEvent.setup();
    render(<Campo options={['YAMAHA', 'HONDA']} />);
    const campo = screen.getByRole('combobox', { name: 'Marca' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.type(campo, 'y');
    await user.click(screen.getByRole('option', { name: 'YAMAHA' }));
    expect(campo).toHaveValue('YAMAHA');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('escolhe pelo teclado e continua aceitando texto livre', async () => {
    const user = userEvent.setup();
    render(<Campo options={['HONDA', 'HYUNDAI']} />);
    const campo = screen.getByRole('combobox', { name: 'Marca' });
    await user.type(campo, 'h{ArrowDown}{ArrowDown}{Enter}');
    expect(campo).toHaveValue('HYUNDAI');
    await user.clear(campo);
    await user.type(campo, 'Marca nova');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(campo).toHaveValue('Marca nova');
  });

  it('fecha a lista com Esc', async () => {
    const user = userEvent.setup();
    render(<Campo options={['HONDA']} />);
    await user.type(screen.getByRole('combobox', { name: 'Marca' }), 'ho');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
