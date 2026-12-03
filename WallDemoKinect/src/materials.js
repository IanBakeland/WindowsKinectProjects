// ─── Content: the materials in the web ──────────────────────────────────────
// Placeholder content until A@W delivers real data. Each item: [name, description, optional image URL].
// Without an image a procedural placeholder swatch is drawn (swatch.js). Each category has a colour per theme.
// Note: the number of materials is compiled into the particle shader (one colour per material), and the
// saved collective memory is only restored when the count matches, so changing this list resets the memory.
import { LC } from './palette.js';

export const PARTNER = 'Partner TBC';

export const CATEGORIES = [
  { name: 'Stone & Ceramics', colors: { light: LC.ombreNaturelle31, dark: LC.ombreNaturelleClaire }, items: [
    ['Natural stone', 'Quarried blocks cut into slabs for floors, facades and worktops. Every piece has its own veining.'],
    ['Terrazzo', 'Marble and glass chips set in a cement or resin binder, ground smooth into a speckled surface.'],
    ['Porcelain tile', 'Dense fired ceramic that barely absorbs water, from thin wall tiles to large outdoor slabs.'],
    ['Clay brick', 'Fired clay units: a traditional facade material, now often reclaimed and reused.'],
    ['Zellige', 'Hand-cut glazed terracotta tiles whose uneven surfaces play with the light.'] ] },
  { name: 'Wood', colors: { light: LC.orangeVif, dark: LC.orangeVif }, items: [
    ['Oak parquet', 'Solid or engineered oak strips laid in patterns such as herringbone or chevron.'],
    ['CLT panels', 'Cross-laminated timber: glued layers of boards that form load-bearing walls and floors.'],
    ['Cork', 'Bark harvested without felling the tree. Warm, acoustic and naturally fire-resistant.'],
    ['Bamboo', 'A fast-growing grass pressed into boards and beams, harder than many hardwoods.'],
    ['Acoustic slats', 'Timber slats on a felt backing that absorb sound and add rhythm to a wall.'] ] },
  { name: 'Metal', colors: { light: LC.bleuOutremerFonce, dark: LC.bleuCeruleen31 }, items: [
    ['Corten steel', 'Weathering steel that forms a stable rust layer and protects itself without paint.'],
    ['Perforated aluminium', 'Lightweight sheets punched with patterns for sun screening, ventilation and filtered views.'],
    ['Brushed brass', 'A copper-zinc alloy with a satin finish that develops a warm patina over time.'],
    ['Zinc cladding', 'Durable roofing and facade sheet that weathers to a soft blue-grey.'] ] },
  { name: 'Glass & Light', colors: { light: LC.bleuCeruleen31, dark: LC.blancIvoire }, items: [
    ['Smart glass', 'Glazing that switches from clear to opaque at the press of a button.'],
    ['Glass block', 'Hollow glass units that let light through while keeping privacy.'],
    ['Linear lighting', 'Continuous LED profiles built into ceilings, walls and furniture.'],
    ['Daylight systems', 'Light shelves, tubes and louvres that bring daylight deeper into a building.'] ] },
  { name: 'Textile & Acoustics', colors: { light: LC.rougeVermillon31, dark: LC.rougeVermillon31 }, items: [
    ['Wool felt', 'Compressed wool fibres: soft, sound-absorbing and naturally flame-retardant.'],
    ['Acoustic baffles', 'Suspended panels that tame reverberation in open offices and halls.'],
    ['Woven facade mesh', 'Stainless steel or fibre mesh that gives a facade the depth of a textile.'],
    ['Recycled PET textile', 'Fabrics and panels made from recycled plastic bottles.'] ] },
  { name: 'Bio-based', colors: { light: LC.vertOliveVif, dark: LC.vertOliveVif }, items: [
    ['Mycelium panels', 'Grown from fungal roots and agricultural waste. Light, insulating and compostable.'],
    ['Hempcrete', 'Hemp shiv mixed with lime: a breathable wall material that stores carbon.'],
    ['Rammed earth', 'Layers of compacted soil forming massive, thermally stable walls.'],
    ['Seaweed insulation', 'Dried seaweed used as insulation, naturally resistant to rot and fire.'],
    ['Straw panels', 'Compressed straw boards for walls and partitions, a by-product of grain farming.'] ] },
  { name: 'Surfaces & Tech', colors: { light: LC.bleuOutremer59, dark: LC.bleuOutremer59 }, items: [
    ['Microcement', 'A thin, seamless cement coating for floors, walls and even furniture.'],
    ['Lime plaster', 'Breathable traditional plaster with a soft, matt, slightly cloudy finish.'],
    ['Solid surface', 'A non-porous acrylic material shaped into seamless counters and sinks.'],
    ['Recycled composites', 'Panels pressed from recycled plastics, textiles or paper, each with its own pattern.'],
    ['Kinetic facade', 'Facade elements that move with the sun, the wind or data.'],
    ['3D-printed concrete', 'Walls printed layer by layer, making curves possible without formwork.'] ] },
];
