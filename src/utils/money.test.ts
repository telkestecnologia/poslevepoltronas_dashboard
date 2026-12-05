import { describe, expect, it } from 'vitest'
import { MAX_CENTS, moneyPreview, parseMoney } from './money'

describe('parseMoney', () => {
  it.each([
    ['70', 7000],
    ['70,5', 7050],
    ['70,50', 7050],
    ['70.5', 7050],
    ['70.50', 7050], // antes virava 705000 (R$ 7.050,00)
    ['0,99', 99],
    ['1.200', 120000],
    ['1.200,00', 120000],
    ['1,200.00', 120000],
    ['12.500.000', 1250000000],
    ['1200', 120000],
    ['1200,5', 120050],
    ['R$ 1.200,00', 120000],
    ['r$70,50', 7050],
    ['  350,00  ', 35000],
    ['0', 0],
  ])('"%s" vira %i centavos', (text, cents) => {
    expect(parseMoney(text)).toBe(cents)
  })

  it.each([
    '', '   ', 'abc', '70,505', '70.505.5', '1,200', '1.20.0', '1,2,3', '70,', '70.', ',50', '.50',
    '-10', '10a', '1.200.00,00', '1,200,00.5', '1.2000', 'R$',
  ])('recusa "%s"', text => {
    expect(parseMoney(text)).toBeNull()
  })

  it('recusa valores acima do maior inteiro do backend', () => {
    expect(parseMoney('21.474.836,47')).toBe(MAX_CENTS)
    expect(parseMoney('21.474.836,48')).toBeNull()
    expect(parseMoney('999999999999999')).toBeNull()
  })
})

describe('moneyPreview', () => {
  it('mostra o valor que será gravado, o aviso de inválido, ou nada com o campo vazio', () => {
    expect(moneyPreview('70.50').replace(/\s/g, ' ')).toBe('= R$ 70,50')
    expect(moneyPreview('70,505')).toMatch(/^Valor inválido/)
    expect(moneyPreview('  ')).toBe('')
  })
})
