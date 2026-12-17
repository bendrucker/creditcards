import test from 'node:test'
import assert from 'node:assert/strict'
import * as hegel from '@hegeldev/hegel'
import * as gs from '@hegeldev/hegel/generators'
import types from 'creditcards-types'
import { card, cvc, expiration } from './index.js'

const DIGITS = '0123456789'

function luhn (number) {
  let sum = 0
  for (let i = 0; i < number.length; i++) {
    let digit = Number(number[number.length - 1 - i])
    if (i % 2 === 1) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
  }
  return number.length > 0 && sum % 10 === 0
}

function withCheckDigit (number) {
  const body = number.slice(0, -1)
  for (let digit = 0; digit < 10; digit++) {
    if (luhn(body + digit)) return body + digit
  }
}

// A number matching the type's pattern, with a valid check digit when the type uses Luhn
function numberOf (type) {
  return gs.fromRegex(type.pattern.source, { alphabet: DIGITS })
    .map(number => type.luhn ? withCheckDigit(number) : number)
}

const anyType = gs.sampledFrom(types)
const digits = gs.text({ alphabet: DIGITS, maxSize: 22 })

test('card properties', async (t) => {
  await t.test('parse keeps exactly the ASCII digits, in order', () => hegel.test((tc) => {
    const chars = tc.draw(gs.arrays(gs.oneOf(
      gs.characters({ alphabet: DIGITS }),
      gs.characters({ excludeCharacters: DIGITS })
    )))
    const input = chars.join('')
    assert.equal(card.parse(input), chars.filter(c => DIGITS.includes(c)).join(''))
  }))

  await t.test('luhn agrees with a reference implementation', () => hegel.test((tc) => {
    const number = tc.draw(digits)
    assert.equal(card.luhn(number), luhn(number))
  }))

  await t.test('isValid with a type agrees with its pattern and Luhn', async (t) => {
    for (const type of types) {
      await t.test(type.name, () => hegel.test((tc) => {
        const number = tc.draw(gs.oneOf(
          numberOf(type),
          gs.fromRegex(type.pattern.source, { alphabet: DIGITS }),
          digits
        ))
        const expected = type.pattern.test(number) && (!type.luhn || luhn(number))
        assert.equal(card.isValid(number, type.name), expected)
      }))
    }
  })

  // Only Luhn-valid numbers: without a type, isValid applies the first type whose
  // pattern matches, so a non-Luhn UnionPay number that also matches Maestro is
  // invalid unless the type is passed.
  await t.test('Luhn-valid numbers of any type are valid without a type', async (t) => {
    for (const type of types) {
      await t.test(type.name, () => hegel.test((tc) => {
        const number = withCheckDigit(tc.draw(gs.fromRegex(type.pattern.source, { alphabet: DIGITS })))
        assert.ok(card.isValid(number), number)
      }))
    }
  })

  await t.test('format then parse returns every prefix of a valid number', async (t) => {
    for (const type of types) {
      await t.test(type.name, () => hegel.test((tc) => {
        const number = tc.draw(numberOf(type))
        for (let length = 1; length <= number.length; length++) {
          const prefix = number.slice(0, length)
          assert.equal(card.parse(card.format(prefix)), prefix)
        }
      }, { testCases: 300 }))
    }
  })

  await t.test('format joins the same groups with any separator', async (t) => {
    for (const type of types) {
      await t.test(type.name, () => hegel.test((tc) => {
        const number = tc.draw(numberOf(type))
        const separator = tc.draw(gs.text({ excludeCharacters: DIGITS + ' ', maxSize: 3 }))
        assert.equal(card.format(number, separator), card.format(number).split(' ').join(separator))
      }))
    }
  })

  await t.test('format leaves numbers of no known type unchanged', () => hegel.test((tc) => {
    const number = tc.draw(digits)
    tc.assume(!card.type(number) && !card.type(number, true))
    assert.equal(card.format(number), number)
  }))
})

test('cvc properties', async (t) => {
  const cvcs = gs.oneOf(gs.text({ alphabet: DIGITS, maxSize: 6 }), gs.text({ maxSize: 6 }))

  await t.test('isValid with a type is a digit string of its cvcLength', () => hegel.test((tc) => {
    const type = tc.draw(anyType)
    const code = tc.draw(cvcs)
    assert.equal(cvc.isValid(code, type.name), /^[0-9]+$/.test(code) && code.length === type.cvcLength)
  }))

  await t.test('isValid without a type matches some type\'s cvcLength', () => hegel.test((tc) => {
    const code = tc.draw(cvcs)
    const expected = /^[0-9]+$/.test(code) && types.some(type => type.cvcLength === code.length)
    assert.equal(cvc.isValid(code), expected)
  }))
})

test('expiration properties', async (t) => {
  const months = gs.integers({ minValue: 1, maxValue: 12 })
  const years = gs.integers({ minValue: 1000, maxValue: 9999 })

  await t.test('isPast is true once the current month is after the expiration month', () => hegel.test((tc) => {
    const month = tc.draw(months)
    const year = tc.draw(years)
    const now = new Date()
    const currentYear = now.getFullYear()
    const currentMonth = now.getMonth() + 1
    const expected = currentYear > year || (currentYear === year && currentMonth > month)
    assert.equal(expiration.isPast(month, year), expected)
  }))

  await t.test('isPast in December agrees with year.isPast', () => hegel.test((tc) => {
    const year = tc.draw(years)
    assert.equal(expiration.isPast(12, year), expiration.year.isPast(year))
    assert.equal(expiration.year.isPast(year), year < new Date().getFullYear())
  }))

  await t.test('year.format then year.parse round trips', () => hegel.test((tc) => {
    const year = tc.draw(gs.integers({ minValue: 1, maxValue: 99999 }))
    assert.equal(expiration.year.parse(expiration.year.format(year)), year)
  }))

  await t.test('two digit years round trip within the current century', () => hegel.test((tc) => {
    const century = Math.floor(new Date().getFullYear() / 100) * 100
    const year = century + tc.draw(gs.integers({ minValue: 0, maxValue: 99 }))
    const short = expiration.year.format(year, true)
    assert.equal(short.length, 2)
    assert.equal(expiration.year.parse(short, true), year)
    assert.equal(expiration.year.parse(Number(short), true), year)
  }))

  await t.test('month.parse reads integers and zero-padded strings', () => hegel.test((tc) => {
    const month = tc.draw(gs.integers({ minValue: 0, maxValue: 99 }))
    const padding = '0'.repeat(tc.draw(gs.integers({ minValue: 0, maxValue: 2 })))
    assert.equal(expiration.month.parse(month), month)
    assert.equal(expiration.month.parse(padding + month), month)
  }))

  const numbers = gs.oneOf(gs.integers(), gs.floats())

  await t.test('month.isValid accepts exactly the integers 1 to 12', () => hegel.test((tc) => {
    const month = tc.draw(numbers)
    assert.equal(expiration.month.isValid(month), Number.isInteger(month) && month >= 1 && month <= 12)
  }))

  await t.test('year.isValid accepts exactly the positive integers', () => hegel.test((tc) => {
    const year = tc.draw(numbers)
    assert.equal(expiration.year.isValid(year), Number.isInteger(year) && year > 0)
  }))
})
