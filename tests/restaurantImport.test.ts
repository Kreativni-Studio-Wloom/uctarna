import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/restaurant/import/route';
import { rateLimit } from '@/lib/loyalty/server/core';

vi.mock('@/lib/firebase-admin', () => ({ adminAuth: { getUser: async () => ({ emailVerified: true }) } }));
vi.mock('@/lib/eet/http', () => ({ requireUser: async () => 'owner', assertEmailVerified: vi.fn() }));
vi.mock('@/lib/employees/server', () => ({
  resolveStoreAccess: async () => ({ store: { type: 'restaurant' } }),
}));
vi.mock('@/lib/loyalty/server/core', () => ({ rateLimit: vi.fn(), HttpError: class extends Error {} }));

const call = vi.fn<typeof fetch>();
const desk = {
  name: '1',
  type: 'square',
  x: 120,
  y: 180,
  seats: 4,
  angle: 0,
  w: 80,
  h: 80,
  uncertain: false,
};
const empty = { rooms: [], perspective: false, incomplete: true, notes: '' };
const room = (objects: unknown[]) => ({ name: 'Sál', objects });

// Skutečné SDK včetně validace a serializace obrázků, pouze HTTP odpovědi jsou lokální.
function respond(result: unknown, tool = false) {
  call.mockResolvedValueOnce(
    Response.json({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-sonnet-4-6',
      content: tool
        ? [{ type: 'tool_use', id: 'tool_1', name: 'json', input: result }]
        : [{ type: 'text', text: JSON.stringify(result) }],
      stop_reason: tool ? 'tool_use' : 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 200 },
    }),
  );
}

async function post(data: Buffer = Buffer.from('%PDF-1.6'), type = 'application/pdf') {
  return POST(
    new Request('http://localhost/api/restaurant/import', {
      method: 'POST',
      headers: { 'x-store-id': 'store', 'content-type': type },
      body: new Uint8Array(data),
    }),
  );
}

function sentPart(n: number) {
  return JSON.parse(String(call.mock.calls[n][1]?.body)).messages[0].content[0];
}

beforeEach(() => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'test');
  vi.stubEnv('RESTAURANT_IMPORT_MODEL', 'claude-sonnet-4-6');
  vi.stubGlobal('fetch', call.mockReset());
  vi.mocked(rateLimit).mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Import plánu restaurace', () => {
  it('ponechá místnosti, čísla a úhly půdorysu z PDF a neduplikuje čísla', async () => {
    respond({
      ...empty,
      incomplete: false,
      rooms: [
        room([
          { ...desk, name: '', x: 340 },
          { ...desk, angle: -90 },
          { ...desk, x: 560 },
        ]),
        room([desk]),
      ],
    });
    const data = await (await post()).json();
    expect(data.rooms[0].objects.map((o: typeof desk) => o.name)).toEqual(['2', '1', '3']);
    expect(data.rooms[0].objects[1].angle).toBe(270);
    expect(data.rooms[1].name).toBe('Sál 2');
    expect(data.uncertainCount).toBe(2);
    expect(call).toHaveBeenCalledTimes(1);
    expect(sentPart(0).type).toBe('document');
  });

  it('označí odhady z fotky a správně otočí snímek bez předání EXIF', async () => {
    const photo = await sharp({ create: { width: 120, height: 80, channels: 3, background: '#222' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    respond({
      ...empty,
      perspective: true,
      incomplete: false,
      rooms: [room([desk, { ...desk, x: 1199, y: 799, seats: 32 }])],
    });
    const data = await (await post(photo, 'image/jpeg')).json();
    expect(data).toMatchObject({ incomplete: true, perspective: true, uncertainCount: 2 });
    expect(data.rooms[0].objects[1]).toMatchObject({ x: 1160, y: 760, seats: 24 });
    const meta = await sharp(Buffer.from(sentPart(0).source.data, 'base64')).metadata();
    expect([meta.width, meta.height, meta.exif]).toEqual([80, 120, undefined]);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('při převodu pohledu od pípy zachová obě řady a předá jen návrh bez pracovního soupisu', async () => {
    // Polohy z ověřeného snímku. Opakování odpovědi nevyžaduje externí fotku ani placené API.
    const positions = [[170, 620], [200, 430], [270, 270], [850, 650], [820, 470], [880, 300], [980, 200]];
    const image = await sharp({ create: { width: 90, height: 120, channels: 3, background: '#444' } })
      .jpeg()
      .toBuffer();
    respond({
      ...empty,
      perspective: true,
      visibleTables: 'Vlevo 3, vpravo 4. Další místnost za dveřmi.',
      rooms: [room(positions.map(([x, y], i) => ({ ...desk, x, y, name: `S${i + 1}` })))],
    });
    const result = await (await post(image, 'image/jpeg')).json();
    expect(result.rooms[0].objects.map(({ x, y }: typeof desk) => [x, y])).toEqual(positions);
    expect(result.uncertainCount).toBe(7);
    expect(result).not.toHaveProperty('visibleTables');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('zopakuje prázdný výsledek se zvýrazněnou verzí a doplní rozměry stolů', async () => {
    const png = await sharp({ create: { width: 60, height: 50, channels: 3, background: '#555' } })
      .png()
      .toBuffer();
    respond(empty);
    respond(
      { perspective: true, rooms: [room([{ name: '', x: 500, y: 650, type: 'round', seats: 0 }])] },
      true,
    );
    const data = await (await post(png, 'image/png')).json();
    expect(data.rooms[0].objects[0]).toMatchObject({
      type: 'round',
      name: '1',
      w: 84,
      h: 84,
      seats: 4,
      uncertain: true,
    });
    expect(sentPart(0).source.media_type).toBe('image/png');
    expect(sentPart(1).source.media_type).toBe('image/jpeg');
    expect(rateLimit).toHaveBeenCalledTimes(1);
  });

  it('při druhém pokusu zachová bar a oddělí překryté stoly z fotky', async () => {
    respond({
      ...empty,
      perspective: true,
      rooms: [room([{ ...desk, x: 600, y: 740, type: 'bar', name: 'Bar', seats: 0 }])],
    });
    respond({ perspective: true, rooms: [room([desk, desk])] }, true);
    const data = await (await post()).json();
    const [left, right, bar] = data.rooms[0].objects;
    expect(bar.type).toBe('bar');
    expect(Math.max(Math.abs(left.x - right.x), Math.abs(left.y - right.y))).toBeGreaterThanOrEqual(80);
  });

  it('po neplatném výstupu použije jednodušší schéma', async () => {
    respond({ rooms: [{}] });
    respond({ perspective: false, rooms: [room([desk])] }, true);
    expect((await post()).status).toBe(200);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('zachová samotný půdorys i bez stolů', async () => {
    respond({ ...empty, rooms: [room([{ ...desk, name: '', type: 'wall', seats: 0 }])] });
    respond(empty, true);
    const data = await (await post()).json();
    expect(data.rooms[0].objects[0].type).toBe('wall');
    expect(data.incomplete).toBe(true);
  });

  it('nepřidá smyšlený stůl, když není vidět vůbec nic', async () => {
    respond(empty);
    respond(empty, true);
    expect((await post()).status).toBe(422);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('odliší chybu služby od nerozpoznaného obrázku', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    call.mockResolvedValueOnce(
      Response.json(
        { type: 'error', error: { type: 'authentication_error', message: 'invalid key' } },
        { status: 401 },
      ),
    );
    expect((await post()).status).toBe(503);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('odmítne poškozený obrázek a bez klíče neúčtuje pokus', async () => {
    expect((await post(Buffer.from('invalid'), 'image/jpeg')).status).toBe(400);
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    expect((await post()).status).toBe(503);
    expect(rateLimit).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
  });
});
