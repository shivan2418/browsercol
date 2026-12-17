package browsercol.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import java.util.function.UnaryOperator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

import net.sf.freecol.common.model.Game;
import net.sf.freecol.common.model.Player;
import net.sf.freecol.common.networking.ChangeSet;
import net.sf.freecol.server.model.ServerGame;
import net.sf.freecol.server.model.ServerPlayer;


/**
 * Autoplay ends the human's turns whatever opens meanwhile (#566). A native
 * nation that makes first contact while the others move opens its dialog
 * then, and the new turn came while it was open: its number was set only
 * once the dialog was answered, after we were made the current player, so
 * autoplay took the turn for the one it had already ended and stopped.
 */
class AutoplayTest {

    private static final Pattern POPUP = Pattern.compile("\"popup\":(\\d+)");

    private final ExecutorService toClient = Executors.newSingleThreadExecutor();
    private final ExecutorService toServer = Executors.newSingleThreadExecutor();
    private final ExecutorService ui = Executors.newCachedThreadPool();
    private ClientEngine client;
    private ServerEngine server;

    /** How far the client's turn number had gone on when it was our turn again with the contact dialog open. */
    private final AtomicInteger turnsWithTheDialogOpen = new AtomicInteger(-1);
    /** How long the contact dialog stays open into our turn. */
    private volatile long dialogMillis = 500;
    /** Autoplay's own limits, unless a test shortens them. */
    private long tryMillis = ClientEngine.TRY_MILLIS, blockedMillis = ClientEngine.BLOCKED_MILLIS;
    /** What was reported as a failure the game cannot go on after. */
    private final List<String> fatal = new CopyOnWriteArrayList<>();
    private final AtomicInteger rounds = new AtomicInteger();
    private final CountDownLatch finished = new CountDownLatch(1);

    @BeforeEach
    void hearFailures() {
        Failures.reportFatalTo(fatal::add);
    }

    @AfterEach
    void stop() {
        Failures.reportFatalTo(detail -> {});
        toClient.shutdownNow();
        toServer.shutdownNow();
        ui.shutdownNow();
    }

    /**
     * Autoplay a new game.
     *
     * @param autoplay How many rounds.
     * @param onTheWire What to make of each message to the server.
     */
    private void start(int autoplay, UnaryOperator<String> onTheWire) throws Exception {
        server = new ServerEngine(xml -> toClient.execute(() -> client.receive(xml)));
        client = new ClientEngine(new ClientEngine.ServerLink() {
                public void connect() { server.connect(); }
                public void post(String xml) {
                    final String sent = onTheWire.apply(xml);
                    if (sent != null) toServer.execute(() -> server.receive(sent));
                }
            }, new ClientEngine.Listener() {
                public void gameStarted(Game game) { }
                public void roundDone(int round, long millis) { rounds.set(round); }
                public void finished(Game game) { finished.countDown(); }
            }, new WebGUI.BrowserUI() {
                public void show(String kind, String json) {
                    final Matcher m = POPUP.matcher(json);
                    if (m.find()) ui.execute(() -> client.popupClosed(Integer.parseInt(m.group(1))));
                }
                public void ask(int id, String kind, String json) {
                    ui.execute(() -> answer(id, kind, json));
                }
                public void command(String name, Runnable run) {
                    new Thread(() -> client.job(run), "web-" + name).start();
                }
                public boolean closesPopups() { return true; }
            });
        client.autoplayLimits(tryMillis, blockedMillis);
        server.startGame("classic", GamePreset.parse("{ \"nation\": \"model.nation.dutch\", \"seed\": 2,"
            + " \"options\": { \"model.option.mapWidth\": 40, \"model.option.mapHeight\": 60 } }"));
        assertTrue(client.startGame(autoplay), "login");
    }

    /** Answer as the page does, with its window reports; the contact dialog only once it is our turn again. */
    private void answer(int id, String kind, String json) {
        client.windowsChanged(true);
        if (json.contains("Meeting the natives")) {
            try {
                final int before = client.getGame().getTurn().getNumber();
                // The others' moves start after the dialog opens, and then it is our turn.
                waitUntil(() -> !client.getClient().currentPlayerIsMyPlayer());
                waitUntil(() -> client.getClient().currentPlayerIsMyPlayer());
                turnsWithTheDialogOpen.set(client.getGame().getTurn().getNumber() - before);
                Thread.sleep(dialogMillis);
            } catch (InterruptedException ex) {
                return;
            }
        }
        client.answer(id, kind.equals("confirm") ? "true" : null);
        client.windowsChanged(false);
    }

    private static void waitUntil(BooleanSupplier what) throws InterruptedException {
        for (int i = 0; i < 6000 && !what.getAsBoolean(); i++) Thread.sleep(10);
    }

    /** A native nation makes first contact with the human, as ServerUnit.csNewContactCheck has it. */
    private void nativesMakeContact() {
        final ServerGame game = (ServerGame)server.getGame();
        final ServerPlayer me = (ServerPlayer)game.getLivePlayerList().stream()
            .filter(p -> !p.isAI() && p.isEuropean()).findFirst().get();
        final Player natives = game.getLivePlayerList().stream().filter(Player::isIndian).findFirst().get();
        final ChangeSet cs = new ChangeSet();
        me.csNativeFirstContact(natives, null, cs);
        game.sendTo(me, cs);
    }

    @Test
    @Timeout(240)
    void aFirstContactWhileTheOthersMoveDoesNotStopIt() throws Exception {
        final AtomicInteger ended = new AtomicInteger();
        start(4, xml -> {
                if (!xml.contains("<endTurn") || ended.incrementAndGet() != 2) return xml;
                // As our second turn ends; not on this thread, which must not wait for the client's reply.
                ui.execute(() -> {
                        nativesMakeContact();
                        toServer.execute(() -> server.receive(xml));
                    });
                return null;
            });
        final boolean done = finished.await(60, TimeUnit.SECONDS);
        assertEquals(1, turnsWithTheDialogOpen.get(), "the new turn's number is set with the dialog still open");
        assertTrue(done, "played " + rounds + " rounds of 4");
    }

    @Test
    @Timeout(240)
    void aDialogLeftOpenUsesUpNoTries() throws Exception {
        tryMillis = 50;
        dialogMillis = 3000; // many times the eight tries
        final AtomicInteger ended = new AtomicInteger();
        start(4, xml -> {
                if (!xml.contains("<endTurn") || ended.incrementAndGet() != 2) return xml;
                ui.execute(() -> {
                        nativesMakeContact();
                        toServer.execute(() -> server.receive(xml));
                    });
                return null;
            });
        assertTrue(finished.await(60, TimeUnit.SECONDS), "played " + rounds + " rounds of 4");
        assertEquals(List.of(), fatal);
    }

    @Test
    @Timeout(240)
    void aTurnTheServerWillNotEndIsReported() throws Exception {
        tryMillis = 50;
        final AtomicInteger ended = new AtomicInteger();
        // The server gets a request it refuses instead, with the same reply id.
        start(4, xml -> {
                if (!xml.contains("<endTurn")) return xml;
                ended.incrementAndGet();
                return xml.replaceAll("<endTurn[^>]*?/>", "<disbandUnit unit=\"unit:none\"/>");
            });
        waitUntil(() -> !fatal.isEmpty());
        assertEquals(1, fatal.size(), "reported once");
        assertTrue(fatal.get(0).contains("Autoplay could not end turn 1"), fatal.get(0));
        assertTrue(ended.get() > 1, "tried " + ended + " times"); // a pop-up opening just then can keep a try from the server
        assertEquals(1, finished.getCount(), "not reported as finished");
    }

    @Test
    @Timeout(240)
    void anEndOfTurnTheServerNeverAnswersIsReported() throws Exception {
        blockedMillis = 1000;
        start(4, xml -> xml.contains("<endTurn") ? null : xml);
        waitUntil(() -> !fatal.isEmpty());
        assertEquals(1, fatal.size(), "reported once");
        assertTrue(fatal.get(0).contains("Autoplay could not end turn 1"), fatal.get(0));
    }
}
