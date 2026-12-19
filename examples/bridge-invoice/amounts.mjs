// Decimal text to six-decimal USDC units. Do not round inputs or use floating point.
export function usdc(text) {
  if (typeof text !== 'string' || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(text)) {
    throw Error('Use up to nine whole digits and six decimal places.')
  }
  const [whole, fraction = ''] = text.split('.')
  const units = BigInt(whole + fraction.padEnd(6, '0'))
  if (!units) throw Error('Both amounts must be positive.')
  return units
}

export function formatUnits(units, decimals = 6) {
  const digits = units.toString().padStart(decimals + 1, '0')
  const tail = digits.slice(-decimals).replace(/0+$/, '').padEnd(2, '0')
  return digits.slice(0, -decimals) + '.' + tail
}

export function compareMinimum(minimum, due) {
  const delta = BigInt(minimum) - usdc(due)
  if (delta === 0n) return 'Quoted minimum equals the target'
  const difference = formatUnits(delta < 0n ? -delta : delta)
  return difference + ' USDC ' + (delta < 0n ? 'below' : 'above') + ' target'
}
