export const testnetIds = { base: 84532n, unichain: 1301n, lasna: 5318007n };

export function validateNetwork(name, chainId) {
  if (!(name in testnetIds) || chainId !== testnetIds[name]) {
    throw new Error(`Deployment blocked: unexpected network for ${name}`);
  }
}

export function requireBudget(name, balance, required) {
  if (balance < required) throw new Error(`Deployment blocked: insufficient test tokens on ${name}`);
}

export function validateRoles(addresses) {
  if (addresses.length !== 5 || new Set(addresses.map(address => address.toLowerCase())).size !== 5
      || addresses.some(address => !/^0x[0-9a-f]{40}$/i.test(address) || /^0x0{40}$/i.test(address))) {
    throw new Error('Deployment blocked: five distinct nonzero wallet addresses are required');
  }
}
