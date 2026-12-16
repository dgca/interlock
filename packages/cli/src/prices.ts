import { readFile } from 'node:fs/promises';
import {
  setPriceTableSchema,
  setStartCostWarningSchema,
  type ModelPrice,
} from '@interlock/core';
export { pricingLines } from '@interlock/core';
import { engineClient } from './engineClient.js';

const json = async (value: string): Promise<unknown> =>
  JSON.parse(
    value.startsWith('@') ? await readFile(value.slice(1), 'utf8') : value,
  );

function parseUsdRate(flag: string, raw: string | undefined): number {
  if (raw === undefined || !raw.trim())
    throw new Error(`Missing value for ${flag}`);
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0)
    throw new Error(`${flag} must be a non-negative rate per million tokens`);
  const micros = Math.round(parsed * 1_000_000);
  if (!Number.isSafeInteger(micros) || micros > 1_000_000_000_000)
    throw new Error(`${flag} exceeds maximum supported rate`);
  return micros;
}

function parseSetModelArgs(args: string[]): ModelPrice {
  const provider = args[0]?.trim();
  const model = args[1]?.trim();
  if (!provider || !model || provider.startsWith('-') || model.startsWith('-'))
    throw new Error(
      'Usage: prices set-model <provider> <model> --input <usd> --output <usd> [--cached-input <usd>] [--cache-write <usd>]',
    );
  let inputMicros: number | undefined;
  let outputMicros: number | undefined;
  let cachedInputMicros: number | undefined;
  let cacheWriteMicros: number | undefined;
  for (let i = 2; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--input') inputMicros = parseUsdRate(arg, args[++i]);
    else if (arg === '--output') outputMicros = parseUsdRate(arg, args[++i]);
    else if (arg === '--cached-input')
      cachedInputMicros = parseUsdRate(arg, args[++i]);
    else if (arg === '--cache-write')
      cacheWriteMicros = parseUsdRate(arg, args[++i]);
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (inputMicros === undefined || outputMicros === undefined)
    throw new Error(
      'Both --input and --output (rate per million tokens) are required',
    );
  return {
    provider,
    model,
    inputMicros,
    outputMicros,
    ...(cachedInputMicros !== undefined ? { cachedInputMicros } : {}),
    ...(cacheWriteMicros !== undefined ? { cacheWriteMicros } : {}),
  };
}

/**
 * Read the price table, replace it with {expectedId, table|null}, or manage
 * individual model entries with `set-model` / `remove-model`.
 * `prices start-warning [json|@file]` reads or sets {threshold|null}.
 */
export async function runPricesCommand(args: string[]) {
  const client = engineClient();
  if (args[0] === 'start-warning') {
    if (args.length > 2)
      throw new Error('Usage: prices start-warning [json|@file]');
    return args[1]
      ? client.prices.setStartWarning.mutate(
          setStartCostWarningSchema.parse(await json(args[1])),
        )
      : client.prices.startWarning.query();
  }
  if (args[0] === 'set-model') {
    const entry = parseSetModelArgs(args.slice(1));
    const current = await client.prices.read.query();
    const models = current.table.models.filter(
      (existing) =>
        !(
          existing.provider.toLowerCase() === entry.provider.toLowerCase() &&
          existing.model.toLowerCase() === entry.model.toLowerCase()
        ),
    );
    models.push(entry);
    return client.prices.set.mutate({
      expectedId: current.id,
      table: { ...current.table, models },
    });
  }
  if (args[0] === 'remove-model') {
    const provider = args[1]?.trim();
    const model = args[2]?.trim();
    if (args.length !== 3 || !provider || !model)
      throw new Error('Usage: prices remove-model <provider> <model>');
    const current = await client.prices.read.query();
    const models = current.table.models.filter(
      (existing) =>
        !(
          existing.provider.toLowerCase() === provider.toLowerCase() &&
          existing.model.toLowerCase() === model.toLowerCase()
        ),
    );
    if (models.length === current.table.models.length)
      throw new Error(`No price entry found for ${provider}/${model}`);
    return client.prices.set.mutate({
      expectedId: current.id,
      table: { ...current.table, models },
    });
  }
  if (args.length > 1) throw new Error('Usage: prices [json|@file]');
  if (!args.length) return client.prices.read.query();
  return client.prices.set.mutate(
    setPriceTableSchema.parse(await json(args[0])),
  );
}
