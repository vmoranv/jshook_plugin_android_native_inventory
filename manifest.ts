import {
  createExtension,
  errorResponse,
  jsonResponse,
} from '@jshookmcp/extension-sdk/plugin';
import type {
  PluginLifecycleContext,
  ToolArgs,
  ToolResponse,
} from '@jshookmcp/extension-sdk/plugin';

const PLUGIN_ID = 'io.github.vmoranv.android.native-inventory';
const PLUGIN_VERSION = '0.0.1';
const TOOL_NAME = 'android_native_inventory';

type JsonRecord = Record<string, unknown>;
type NativeLibEntry = { path: string; abi: string; name: string };

function readTextContent(result: ToolResponse): string {
  const block = result.content.find(
    (item): item is { type: 'text'; text: string } =>
      item.type === 'text' && typeof item.text === 'string',
  );
  if (!block) throw new Error('Tool did not return text content');
  return block.text;
}

function parseToolPayload(result: ToolResponse): JsonRecord {
  const parsed = JSON.parse(readTextContent(result)) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Tool did not return a JSON object');
  }
  return parsed as JsonRecord;
}

async function invokeJsonTool(
  ctx: PluginLifecycleContext,
  name: string,
  args: Record<string, unknown>,
): Promise<JsonRecord> {
  return parseToolPayload(await ctx.invokeTool(name, args));
}

function isNativeLibEntry(value: unknown): value is NativeLibEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.path === 'string' &&
    typeof record.abi === 'string' &&
    typeof record.name === 'string'
  );
}

async function handleNativeInventory(args: ToolArgs, ctx: PluginLifecycleContext) {
  const apkPath = typeof args.apkPath === 'string' ? args.apkPath.trim() : '';
  if (!apkPath) {
    return errorResponse(TOOL_NAME, new Error('apkPath is required'));
  }

  try {
    const payload = await invokeJsonTool(ctx, 'apk_native_libs_list', { apkPath });
    const rawLibraries = Array.isArray(payload.libraries) ? payload.libraries : [];
    const libraries = rawLibraries.filter(isNativeLibEntry);

    const abiCounts = libraries.reduce<Record<string, number>>((acc, entry) => {
      acc[entry.abi] = (acc[entry.abi] ?? 0) + 1;
      return acc;
    }, {});

    const groupedByAbi = Object.fromEntries(
      Object.entries(
        libraries.reduce<Record<string, string[]>>((acc, entry) => {
          acc[entry.abi] ??= [];
          acc[entry.abi].push(entry.name);
          return acc;
        }, {}),
      ).map(([abi, names]) => [abi, names.sort((left, right) => left.localeCompare(right))]),
    );

    const hintFlags = {
      includesFlutterEngine: libraries.some((entry) => entry.name === 'libflutter.so'),
      includesAppPayload: libraries.some((entry) => entry.name === 'libapp.so'),
      includesNativeLoader: libraries.some((entry) => entry.name === 'libloader.so'),
      includesSecurityNames: libraries
        .map((entry) => entry.name.toLowerCase())
        .filter((name) => /sec|protect|shield|guard|encrypt|crypto/.test(name)),
    };

    return jsonResponse({
      success: true,
      apkPath,
      totalNativeLibraries: libraries.length,
      abiCounts,
      groupedByAbi,
      hintFlags,
      libraries,
    });
  } catch (error) {
    return errorResponse(TOOL_NAME, error, { apkPath });
  }
}

export default createExtension(PLUGIN_ID, PLUGIN_VERSION)
  .name('Android Native Inventory')
  .description('Inventory packaged Android native libraries, ABI coverage, and common Flutter/native RE indicators.')
  .author('vmoranv')
  .sourceRepo('https://github.com/vmoranv/jshook_plugin_android_native_inventory')
  .compatibleCore('>=0.1.0')
  .profile(['workflow', 'full'])
  .allowTool('apk_native_libs_list')
  .metric('android_native_inventory_calls_total')
  .tool(
    TOOL_NAME,
    'List APK native libraries, group them by ABI, and highlight useful reverse-engineering hints.',
    {
      apkPath: {
        type: 'string',
        description: 'Absolute or relative path to the target APK file.',
      },
    },
    handleNativeInventory,
  );
