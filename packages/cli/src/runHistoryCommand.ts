import type { engineClient } from './engineClient.js';
import { parse } from './json.js';
export async function runHistoryCommand(
  client: ReturnType<typeof engineClient>,
  args: string[],
) {
  if (args.length !== 1)
    throw new Error(
      'Usage: run-history <json|@file> (action: preview, delete, settings, configure, status, folder_settings, folder_status or configure_folders (expectedRevision, days or null, preserve from folder_status.pending ends interrupted cleanup under Keep, acknowledgeDeletion:true for timed deletion); deletion requires reviewed root confirmations and acknowledgeHistoryLoss:true)',
    );
  const { historyRequestSchema } = await import('@interlock/core');
  const request = historyRequestSchema.parse({
    request: (await parse(args[0])) as unknown,
  }).request;
  if (
    request.action === 'folder_settings' ||
    request.action === 'folder_status'
  )
    return client.runs.folderSettings.query();
  if (request.action === 'configure_folders') {
    return client.runs.configureFolders.mutate(parameters(request));
  }
  if (request.action === 'status') return client.runs.retentionStatus.query();
  if (request.action === 'settings') {
    return client.runs.retentionSettings.query(parameters(request));
  }
  if (request.action === 'configure') {
    return client.runs.configureRetention.mutate(parameters(request));
  }
  if (request.action === 'preview') {
    return client.runs.previewHistoryDeletion.query(parameters(request));
  }
  return client.runs.deleteHistory.mutate(parameters(request));
}

function parameters<T extends { action: string }>({ action: _, ...input }: T) {
  void _;
  return input;
}
