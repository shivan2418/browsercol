package browsercol.web;

import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.File;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import java.util.zip.ZipFile;

import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamReader;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;


/**
 * The rivers in the shipped Top-down maps run as connected courses (#564). A river style's digits (N, E, S, W, as
 * in Direction.edgeNeighbours) name river tiles that connect back, or water the river flows into; and each group of
 * touching river tiles is joined as one tree, so a river has no loops and no ladders where it is two tiles wide.
 * The resample once worked the connections out against the old staggered map, which left most river tiles with
 * style 0000 beside other river tiles.
 */
class RiverStylesTest {

    private static final int[][] EDGES = { { 0, -1 }, { 1, 0 }, { 0, 1 }, { -1, 0 } };
    private static final Set<String> WATER = Set.of(
        "model.tile.ocean", "model.tile.lake", "model.tile.highSeas", "model.tile.greatRiver");

    static Stream<String> maps() {
        return Arrays.stream(new File("data/maps").list()).filter(n -> n.endsWith(".fsm")).sorted();
    }

    private record Tile(String type, String river) {}

    private static java.util.Map<Long, Tile> read(File fsm) throws Exception {
        final java.util.Map<Long, Tile> tiles = new HashMap<>();
        try (ZipFile zip = new ZipFile(fsm); InputStream in = zip.getInputStream(zip.getEntry("savegame.xml"))) {
            final XMLStreamReader r = XMLInputFactory.newFactory().createXMLStreamReader(in);
            long key = -1;
            String type = null;
            while (r.hasNext()) {
                if (r.next() != XMLStreamConstants.START_ELEMENT) continue;
                switch (r.getLocalName()) {
                case "tile" -> {
                    key = key(Integer.parseInt(r.getAttributeValue(null, "x")),
                              Integer.parseInt(r.getAttributeValue(null, "y")));
                    type = r.getAttributeValue(null, "type");
                    tiles.put(key, new Tile(type, null));
                }
                case "tileImprovement" -> {
                    if ("model.improvement.river".equals(r.getAttributeValue(null, "type"))) {
                        tiles.put(key, new Tile(type, r.getAttributeValue(null, "style")));
                    }
                }
                default -> { }
                }
            }
        }
        return tiles;
    }

    private static long key(int x, int y) {
        return ((long)x << 32) | (y & 0xffffffffL);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("maps")
    void everyRiverIsOneConnectedTreeThatMatchesItsNeighbours(String name) throws Exception {
        final java.util.Map<Long, Tile> tiles = read(new File("data/maps", name));
        final List<String> wrong = new ArrayList<>();
        final Set<Long> seen = new HashSet<>();
        for (java.util.Map.Entry<Long, Tile> e : tiles.entrySet()) {
            final Tile t = e.getValue();
            if (t.river() == null) continue;
            final int x = (int)(e.getKey() >> 32), y = (int)(long)e.getKey();
            for (int i = 0; i < EDGES.length; i++) {
                final Tile n = tiles.get(key(x + EDGES[i][0], y + EDGES[i][1]));
                final boolean connected = t.river().charAt(i) != '0';
                final boolean back = n != null && n.river() != null && n.river().charAt((i + 2) % 4) != '0';
                final boolean water = n != null && WATER.contains(n.type());
                if (connected && !back && !water) wrong.add(x + "," + y + " " + t.river() + " joins nothing at " + i);
            }
            // The group of touching river tiles this one is in: n tiles joined by n - 1 links is one tree.
            if (!seen.add(e.getKey())) continue;
            int count = 0, links = 0;
            final ArrayDeque<Long> queue = new ArrayDeque<>(List.of(e.getKey()));
            while (!queue.isEmpty()) {
                final long k = queue.poll();
                count++;
                final int kx = (int)(k >> 32), ky = (int)k;
                for (int i = 0; i < EDGES.length; i++) {
                    final long nk = key(kx + EDGES[i][0], ky + EDGES[i][1]);
                    final Tile n = tiles.get(nk);
                    if (n == null || n.river() == null) continue;
                    if (tiles.get(k).river().charAt(i) != '0') links++;
                    if (seen.add(nk)) queue.add(nk);
                }
            }
            if (links / 2 != count - 1) {
                wrong.add("the river at " + x + "," + y + " has " + count + " tiles and " + links / 2 + " links");
            }
        }
        assertTrue(wrong.isEmpty(), wrong.size() + " wrong rivers in " + name + ", first: "
            + wrong.subList(0, Math.min(5, wrong.size())));
    }
}
