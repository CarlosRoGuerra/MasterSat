import { describe, expect, it } from 'vitest';

import { modelosDaMarca, type MarcasModelos } from './marcas-modelos';

const dados: MarcasModelos = {
  marcas: [{ nome: 'YAMAHA', total: 3 }, { nome: 'HONDA', total: 1 }],
  modelos: [
    { marca: 'YAMAHA', nome: 'XTZ 250 LANDER', total: 2 },
    { marca: 'HONDA', nome: 'CG 160', total: 1 },
    { marca: 'YAMAHA', nome: 'FAZER 250', total: 1 },
    { marca: null, nome: 'BAU REFRIGERADO', total: 1 },
  ],
};

describe('modelosDaMarca', () => {
  it('marca já cadastrada: só os modelos dela e os sem marca, sem diferenciar caixa', () => {
    expect(modelosDaMarca(dados, 'yamaha')).toEqual(['XTZ 250 LANDER', 'FAZER 250', 'BAU REFRIGERADO']);
  });

  it('marca vazia ou nova: todos os modelos', () => {
    const todos = ['XTZ 250 LANDER', 'CG 160', 'FAZER 250', 'BAU REFRIGERADO'];
    expect(modelosDaMarca(dados, '')).toEqual(todos);
    expect(modelosDaMarca(dados, 'Marca nova')).toEqual(todos);
  });

  it('sem dados carregados: nenhuma sugestão', () => {
    expect(modelosDaMarca(null, 'YAMAHA')).toEqual([]);
  });
});
