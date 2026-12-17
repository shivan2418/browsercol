package browsercol.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.TreeMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BooleanSupplier;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

import net.sf.freecol.common.model.Colony;
import net.sf.freecol.common.model.Game;
import net.sf.freecol.common.model.Monarch;
import net.sf.freecol.common.model.Monarch.MonarchAction;
import net.sf.freecol.common.model.Player;
import net.sf.freecol.common.model.Turn;
import net.sf.freecol.common.option.GameOptions;
import net.sf.freecol.common.util.RandomChoice;
import net.sf.freecol.server.model.ServerPlayer;


/**
 * The classic tax rule (model.option.classicTaxes, #556): the King changes
 * the tax on Colonization (1994)'s clock and by its amounts, not at random.
 * The numbers are in docs/research/col1-tax-rule.md.
 */
class ClassicTaxTest {

    private final ExecutorService toClient = Executors.newSingleThreadExecutor();
    private final ExecutorService toServer = Executors.newSingleThreadExecutor();
    private final ExecutorService ui = Executors.newSingleThreadExecutor();
    private ServerEngine server;
    private ClientEngine client;

    /** The questions the fake Browser UI was asked, as "kind json". */
    private final List<String> asked = new CopyOnWriteArrayList<>();
    /** What it answers the King with. */
    private volatile String toTheKing = "true";

    @AfterEach
    void stop() {
        toClient.shutdownNow();
        toServer.shutdownNow();
        ui.shutdownNow();
        server = null;
        client = null;
    }

    private void start(String level, boolean classic) throws Exception {
        final CountDownLatch ourTurn = new CountDownLatch(1);
        server = new ServerEngine(xml -> toClient.execute(() -> client.receive(xml)));
        client = new ClientEngine(new ClientEngine.ServerLink() {
                public void connect() { server.connect(); }
                public void post(String xml) { toServer.execute(() -> server.receive(xml)); }
            }, new ClientEngine.Listener() {
                public void gameStarted(Game game) { }
                public void roundDone(int round, long millis) { }
                public void finished(Game game) { ourTurn.countDown(); }
            }, new WebGUI.BrowserUI() {
                public void show(String kind, String json) { }
                public void ask(int id, String kind, String json) {
                    asked.add(kind + " " + json);
                    final String answer = "confirm".equals(kind) ? toTheKing
                        : "endTurn".equals(kind) ? "ok"
                        : "father".equals(kind) || "choice".equals(kind) ? "0" : null;
                    ui.execute(() -> client.answer(id, answer));
                }
            });
        server.startGame("classic", GamePreset.parse("{\"difficulty\":\"model.difficulty." + level + "\","
            + "\"nation\":\"model.nation.dutch\",\"seed\":1,\"options\":{"
            + "\"model.option.mapWidth\":40,\"model.option.mapHeight\":60,"
            + (classic ? "\"model.option.classicTaxes\":true," : "")
            + "\"model.option.fogOfWar\":false}}"));
        assertTrue(client.startGame(0), "login");
        FirstTurn.await(ourTurn);
    }

    /** The human player, on the server. */
    private ServerPlayer us() {
        return server.getGame().getFreeColGameObject(client.getClient().getMyPlayer().getId(), ServerPlayer.class);
    }

    private Player rival() {
        return server.getGame().getLiveEuropeanPlayerList(us()).get(0);
    }

    private Colony addColony() {
        final String id = (String)((Map<?, ?>)JsonReader.read(server.debug("{\"action\":\"addColony\"}"))).get("colony");
        return server.getGame().getFreeColGameObject(id, Colony.class);
    }

    private static void set(Object o, Class<?> c, String field, Object value) throws Exception {
        final Field f = c.getDeclaredField(field);
        f.setAccessible(true);
        f.set(o, value);
    }

    private void rebels(Colony colony, int percent) throws Exception {
        set(colony, Colony.class, "sonsOfLiberty", percent);
    }

    /** The turns, counted from 0 as the original does, on which the player's tax is due up to a year. */
    private List<Integer> dueTurns(Player player, int toYear) {
        final Game game = server.getGame();
        final Turn now = game.getTurn();
        final List<Integer> ret = new ArrayList<>();
        try {
            player.setTax(20); // neither end of the scale can swallow the change
            for (int n = 1; Turn.getTurnYear(n) <= toYear; n++) {
                game.setTurn(new Turn(n));
                if (player.getMonarch().rollClassicTax(new Random(n)) != 0) ret.add(n - 1);
            }
        } finally {
            game.setTurn(now);
            player.setTax(0);
        }
        return ret;
    }

    /** How often each change comes up in 4000 rolls on a turn when it is due. */
    private Map<Integer, Integer> changes(int tax) throws Exception {
        final Game game = server.getGame();
        final Turn now = game.getTurn();
        final Map<Integer, Integer> ret = new TreeMap<>();
        final Random random = new Random(7);
        try {
            game.setTurn(new Turn(45));
            us().setTax(tax);
            for (int i = 0; i < 4000; i++) {
                set(us().getMonarch(), Monarch.class, "weddings", 0);
                ret.merge(us().getMonarch().rollClassicTax(random), 1, Integer::sum);
            }
        } finally {
            game.setTurn(now);
            us().setTax(0);
        }
        return ret;
    }

    /** On Discoverer, the turns the original's raises fell on in 44 measured games (col1-tax-observed.md). */
    @Test
    @Timeout(300)
    void theClockOnTheEasiestLevelIsTheOneMeasured() throws Exception {
        start("veryEasy", true);
        assertEquals(List.of(), dueTurns(us(), 1800), "no colony, no tax");
        addColony();
        assertEquals(List.of(44, 66, 88, 114, 133, 152, 171, 190, 209, 228, 247, 266, 285, 304,
            320, 336, 352, 368, 384, 400), dueTurns(us(), 1750));
        assertEquals(List.of(416, 429, 442, 455, 468, 481, 494, 507), dueTurns(us(), 1800).stream()
            .filter(t -> t > 410).toList(), "every 13 turns after 1750");
    }

    /** The hardest level is 8 turns quicker, and a computer nation's clock is the middle level's at any level. */
    @Test
    @Timeout(300)
    void harderLevelsTickFasterButComputerNationsDoNot() throws Exception {
        start("veryHard", true);
        addColony();
        assertEquals(List.of(42, 56, 70, 84, 98), dueTurns(us(), 1600).subList(0, 5));
        us().setAI(true);
        try {
            assertEquals(List.of(36, 54, 72, 90, 108, 120, 135), dueTurns(us(), 1620).subList(0, 7));
        } finally {
            us().setAI(false);
        }
    }

    /** Loyal colonies get small raises and, taxed highly, cuts; rebellious ones get no cut and large raises. */
    @Test
    @Timeout(300)
    void rebelsBringLargeRaisesAndAHighTaxBringsCuts() throws Exception {
        start("veryEasy", true);
        final Colony colony = addColony();

        rebels(colony, 33); // the measured games' level: 1,478 raises, no cut
        final Map<Integer, Integer> measured = changes(20);
        assertEquals(List.of(1, 2, 3, 4, 5, 6, 7, 8), List.copyOf(measured.keySet()));
        assertTrue(measured.get(1) > measured.get(2) && measured.get(2) > measured.get(3), measured.toString());

        rebels(colony, 0);
        final Map<Integer, Integer> loyal = changes(60);
        assertEquals(-5, ((TreeMap<Integer, Integer>)loyal).firstKey(), "a cut of 2 to 5");
        assertFalse(loyal.containsKey(-1), loyal.toString());
        assertTrue(loyal.getOrDefault(5, 0) == 0, "and no Stamp Act: " + loyal);

        rebels(colony, 100);
        final Map<Integer, Integer> rebellious = changes(0);
        assertEquals(List.of(5, 6, 7, 8), List.copyOf(rebellious.keySet()).stream().filter(c -> c >= 5).toList());
        assertFalse(rebellious.containsKey(1), "no wedding for rebels: " + rebellious);

        rebels(colony, 0);
        assertEquals(-1, ((TreeMap<Integer, Integer>)changes(1)).firstKey(), "not below 0");
    }

    /** 75% at every level, though FreeCol's easiest level stops at 50. */
    @Test
    @Timeout(300)
    void theTaxStopsAt75() throws Exception {
        start("veryEasy", true);
        rebels(addColony(), 100);
        final Map<Integer, Integer> near = changes(74);
        assertEquals(List.of(1), List.copyOf(near.keySet()));
        assertEquals(List.of(0), List.copyOf(changes(75).keySet()));
    }

    /** After 30 weddings among all the nations, the +1 raises become +2. */
    @Test
    @Timeout(300)
    void theKingsCelebrateThirtyWeddings() throws Exception {
        start("veryEasy", true);
        rebels(addColony(), 10);
        us().setTax(20);
        final Game game = server.getGame();
        set(rival().getMonarch(), Monarch.class, "weddings", 29);
        game.setTurn(new Turn(45));
        int ones = 0;
        final Random random = new Random(3);
        for (int i = 0; i < 200; i++) if (us().getMonarch().rollClassicTax(random) == 1) ones++;
        assertEquals(1, ones);
    }

    /** A save keeps the rule and the weddings celebrated so far. */
    @Test
    @Timeout(300)
    void aSaveKeepsTheRuleAndTheWeddings() throws Exception {
        start("veryEasy", true);
        set(us().getMonarch(), Monarch.class, "weddings", 12);
        final ServerEngine loaded = new ServerEngine(xml -> { });
        loaded.loadGame(server.saveGame(null));
        assertTrue(loaded.getGame().getSpecification().getBoolean(GameOptions.CLASSIC_TAXES));
        final Field f = Monarch.class.getDeclaredField("weddings");
        f.setAccessible(true);
        assertEquals(12, f.get(loaded.getGame().getFreeColGameObject(us().getId(), ServerPlayer.class).getMonarch()));
    }

    /** With the rule off nothing is due, and the random choices still have the taxes; on, they have none. */
    @Test
    @Timeout(300)
    void theRandomTaxChangesGoOnlyWithTheRule() throws Exception {
        for (boolean classic : new boolean[] { false, true }) {
            start("medium", classic);
            assertEquals(classic, server.getGame().getSpecification().getBoolean(GameOptions.CLASSIC_TAXES));
            addColony();
            server.getGame().setTurn(new Turn(37)); // 36 turns in: due on the middle level
            us().setTax(40);
            assertEquals(classic, us().getMonarch().rollClassicTax(new Random(1)) != 0);
            server.getGame().setTurn(new Turn(100));
            int taxes = 0, all = 0;
            for (RandomChoice<MonarchAction> c : us().getMonarch().getActionChoices()) {
                all += c.getProbability();
                if (c.getObject().name().contains("TAX")) taxes += c.getProbability();
            }
            assertEquals(classic ? 0 : 20, taxes);
            assertTrue(all >= 120, "the taxes' weight goes to doing nothing: " + all);
        }
    }

    // Whole turns ---------------------------------------------------------

    /** End the turn before the first classic raise of the easiest level, and wait until it is our turn again. */
    private void playTheFirstRaise() throws Exception {
        server.getGame().setTurn(new Turn(44));
        client.getGame().setTurn(new Turn(44));
        assertTrue(client.getCommands().endTurn(), "end turn");
        eventually("turn 45 is ours", () -> client.getClient().currentPlayerIsMyPlayer()
            && client.getGame().getTurn().getNumber() == 45);
    }

    private static void eventually(String what, BooleanSupplier ok) throws InterruptedException {
        for (int i = 0; i < 3000 && !ok.getAsBoolean(); i++) Thread.sleep(20);
        assertTrue(ok.getAsBoolean(), what);
    }

    private void tradedFurs(Colony colony) {
        us().getMarket().getMarketData(server.getGame().getSpecification().getGoodsType("model.goods.furs")).setTraded(true);
        server.debug("{\"action\":\"addGoods\",\"type\":\"model.goods.furs\",\"amount\":100,\"x\":"
            + colony.getTile().getX() + ",\"y\":" + colony.getTile().getY() + "}");
    }

    private String king() {
        return asked.stream().filter(q -> q.startsWith("confirm") && q.contains("tax"))
            .reduce((a, b) -> a + "\n" + b).orElse("");
    }

    /** With nothing to boycott the King raises the tax without asking, and the client hears of it. */
    @Test
    @Timeout(300)
    void aRaiseWithNothingToBoycottIsTold() throws Exception {
        start("veryEasy", true);
        addColony();
        playTheFirstRaise();
        eventually("the tax is up", () -> us().getTax() > 0);
        eventually("and the client's", () -> client.getClient().getMyPlayer().getTax() == us().getTax());
        eventually("and we are told", () -> king().contains("raise your tax rate by " + us().getTax() + "%"));
        assertFalse(king().contains("%amount%") || king().contains("boycott"), king());
    }

    /** With goods to boycott we are asked, and accepting sets the tax. */
    @Test
    @Timeout(300)
    void aRaiseCanBeAccepted() throws Exception {
        start("veryEasy", true);
        tradedFurs(addColony());
        playTheFirstRaise();
        eventually("the tax is up", () -> us().getTax() > 0);
        assertTrue(king().contains("boycott") && !king().contains("%amount%"), king());
    }

    /** Refusing keeps the tax and has the goods boycotted. */
    @Test
    @Timeout(300)
    void aRaiseCanBeRefused() throws Exception {
        start("veryEasy", true);
        toTheKing = "false";
        tradedFurs(addColony());
        playTheFirstRaise();
        eventually("the furs are boycotted", () ->
            us().getArrears(server.getGame().getSpecification().getGoodsType("model.goods.furs")) > 0);
        assertEquals(0, us().getTax());
    }
}
