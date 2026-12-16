package browsercol.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiPredicate;
import java.util.function.BooleanSupplier;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

import net.sf.freecol.common.model.Game;
import net.sf.freecol.common.model.IndianSettlement;
import net.sf.freecol.common.model.Map;
import net.sf.freecol.common.model.Tile;
import net.sf.freecol.common.model.Unit;
import net.sf.freecol.server.model.ServerPlayer;
import net.sf.freecol.server.model.ServerUnit;


/**
 * A Go To to a tile the player has not explored: the unit sets off on a
 * guess, looks at each step whether the way is still open, steps round what
 * is in the way if that is short, and else stops and asks for orders.
 */
class GoToUnexploredTest {

    private static final String OTHERS = Stream.of("english", "french", "spanish", "apache", "arawak", "aztec",
        "cherokee", "inca", "iroquois", "sioux", "tupi")
        .map(n -> "\"model.nation." + n + "\"").collect(Collectors.joining(","));
    private static final String SCOUT = "model.unit.seasonedScout";

    private final ExecutorService toClient = Executors.newSingleThreadExecutor();
    private final ExecutorService toServer = Executors.newSingleThreadExecutor();
    /** The player's commands, one at a time, as ClientMain runs them. */
    private final ExecutorService commands = Executors.newSingleThreadExecutor();
    /** The questions the Engine asks, and the windows it shows. */
    private final List<String> asked = new CopyOnWriteArrayList<>();
    /** A question with this in it stays open: its id goes to {@link #heldQuestion}. */
    private volatile String hold = null;
    private volatile Integer heldQuestion = null;
    /** How many moves the client sent the server, which answers none until this, if set, counts down. */
    private final AtomicInteger moves = new AtomicInteger();
    private volatile CountDownLatch slowMove = null;
    private ServerEngine server;
    private ClientEngine client;

    @AfterEach
    void stop() {
        toClient.shutdownNow();
        toServer.shutdownNow();
        commands.shutdownNow();
    }

    private static void eventually(String what, BooleanSupplier ok) throws InterruptedException {
        for (int i = 0; i < 1500 && !ok.getAsBoolean(); i++) Thread.sleep(20);
        assertTrue(ok.getAsBoolean(), what);
    }

    /** Start a game with no rumours; the fake Browser UI ends turns and cancels every other question. */
    private void startGame() throws Exception {
        startGame(false);
    }

    /** As {@link #startGame()}; an empty world has no natives and no other Europeans, who could step into a unit's way. */
    private void startGame(boolean empty) throws Exception {
        final CountDownLatch finished = new CountDownLatch(1);
        server = new ServerEngine(xml -> toClient.execute(() -> client.receive(xml)));
        client = new ClientEngine(new ClientEngine.ServerLink() {
                public void connect() { server.connect(); }
                public void post(String xml) {
                    final CountDownLatch wait = xml.contains("<move ") ? slowMove : null;
                    if (xml.contains("<move ")) moves.incrementAndGet();
                    toServer.execute(() -> {
                            if (wait != null) await(wait);
                            server.receive(xml);
                        });
                }
            }, new ClientEngine.Listener() {
                public void gameStarted(Game game) { }
                public void roundDone(int round, long millis) { }
                public void finished(Game game) { finished.countDown(); }
            }, new WebGUI.BrowserUI() {
                public void show(String kind, String json) { asked.add(kind + ":" + json); }
                public void ask(int id, String kind, String json) {
                    asked.add(kind + ":" + json);
                    if (hold != null && json.contains(hold)) {
                        heldQuestion = id;
                        return;
                    }
                    final String answer = kind.equals("endTurn") ? "ok" : null;
                    toClient.execute(() -> client.answer(id, answer));
                }
                public void command(String name, Runnable run) { send(run); }
            });
        server.startGame("classic", GamePreset.parse("{\"seed\":1,\"nation\":\"model.nation.dutch\""
            + (empty ? ",\"unavailable\":[" + OTHERS + "]" : "") + "}"));
        assertTrue(client.startGame(0), "login");
        FirstTurn.await(finished);
        // A rumour asks whether to explore it, and ends the Go To if not: none where the units go.
        for (Tile t : truth().getTileList(t -> t.hasLostCityRumour() && !clientTile(t).isExplored())) {
            t.removeLostCityRumour();
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
    }

    /** Run a player's command, and what follows every command. */
    private Future<?> send(Runnable run) {
        return commands.submit(() -> client.job(() -> {
                run.run();
                client.getCommands().afterCommand();
            }));
    }

    private void goTo(Unit unit, Tile to) throws Exception {
        final AtomicBoolean ok = new AtomicBoolean();
        send(() -> ok.set(client.getCommands().goTo(unit.getId(), to.getX(), to.getY()))).get(60, TimeUnit.SECONDS);
        assertTrue(ok.get(), "it sets off");
    }

    private Map truth() {
        return server.getGame().getMap();
    }

    private Tile clientTile(Tile t) {
        return client.getGame().getMap().getTile(t.getX(), t.getY());
    }

    /** Whether the client knows nothing of a tile nor of any within a radius of it. */
    private boolean unexploredAround(Tile t, int radius) {
        if (clientTile(t).isExplored()) return false;
        for (Tile n : t.getSurroundingTiles(1, radius)) if (clientTile(n).isExplored()) return false;
        return true;
    }

    private static boolean quiet(Tile t) {
        return t.getUnitCount() == 0 && !t.hasSettlement();
    }

    /** No settlement near a tile, whose people could stand in a unit's way. */
    private static boolean remote(Tile t, int radius) {
        if (!quiet(t)) return false;
        for (Tile n : t.getSurroundingTiles(1, radius)) if (!quiet(n)) return false;
        return true;
    }

    /**
     * Land to set a scout down on, and a tile some way off for it to go to,
     * both unexplored and remote, clear of the polar strips.
     */
    private Tile[] pair(BiPredicate<Tile, Tile> fits) {
        final int polar = truth().getHeight() / 6;
        for (Tile from : truth().getTileList(t -> t.isLand() && t.getY() > polar
                && t.getY() < truth().getHeight() - polar && remote(t, 2) && unexploredAround(t, 4))) {
            for (Tile to : from.getSurroundingTiles(8, 12)) {
                if (remote(to, 2) && unexploredAround(to, 1) && fits.test(from, to)) return new Tile[] { from, to };
            }
        }
        return null;
    }

    /** Nothing but empty land between two tiles, whichever of the shortest ways a unit takes. */
    private static boolean openLand(Tile from, Tile to) {
        final int distance = from.getDistanceTo(to);
        for (Tile t : from.getSurroundingTiles(1, distance)) {
            if (t != to && from.getDistanceTo(t) + t.getDistanceTo(to) == distance
                && !(t.isLand() && quiet(t))) return false;
        }
        return true;
    }

    private Unit addScout(Tile at) throws InterruptedException {
        return addUnit(SCOUT, "model.role.scout", at);
    }

    private Unit addUnit(String type, String role, Tile at) throws InterruptedException {
        server.debug("{\"action\":\"addUnit\",\"type\":\"" + type + "\",\"role\":\"" + role + "\",\"x\":"
            + at.getX() + ",\"y\":" + at.getY() + "}");
        final Tile tile = clientTile(at);
        eventually("the new unit", () -> tile.getUnitList().stream().anyMatch(u -> u.getType().getId().equals(type)));
        return tile.getUnitList().stream().filter(u -> u.getType().getId().equals(type)).findFirst().get();
    }

    private void endTurn() throws InterruptedException {
        final int turn = client.getGame().getTurn().getNumber();
        send(() -> client.getCommands().endTurn());
        for (int i = 0; i < 3000; i++) {
            if (client.getClient().currentPlayerIsMyPlayer()
                && client.getGame().getTurn().getNumber() > turn) return;
            if (i % 100 == 99) send(() -> client.getCommands().endTurn()); // a no-op while the AI plays
            Thread.sleep(20);
        }
        throw new AssertionError("the turn ended within 60 s; asked " + asked);
    }

    /** Send a unit, and play turns until its Go To is over. */
    private void sendAndPlay(Unit unit, Tile to, int turns) throws Exception {
        final Tile from = unit.getTile();
        goTo(unit, to);
        assertNotEquals(from, unit.getTile(), () -> "it moves at once; asked " + asked);
        playOn(unit, turns);
    }

    /** Whether a unit has more to do this turn: not if it has too few moves for its next step, which skips it. */
    private static boolean goesOn(Unit unit) {
        return unit.getDestination() != null && unit.getMovesLeft() > 0
            && unit.getState() == Unit.UnitState.ACTIVE;
    }

    /** Play turns until a unit's Go To is over. */
    private void playOn(Unit unit, int turns) throws Exception {
        for (int i = 0; i < turns && unit.getDestination() != null && !unit.isDisposed(); i++) {
            // It goes on by itself past the dialogs the way brings up.
            for (int w = 0; w < 100 && goesOn(unit); w++) Thread.sleep(20);
            assertFalse(goesOn(unit),
                () -> "it uses its moves: " + unit + " at " + unit.getTile() + "; asked " + asked);
            if (unit.getDestination() == null) break;
            endTurn();
            send(() -> client.getCommands().executeGotoOrders()).get(60, TimeUnit.SECONDS);
        }
        assertNull(unit.getDestination(), () -> "the Go To is over: " + unit + " at " + unit.getTile()
            + "; asked " + asked);
    }

    private boolean toldItCannot() {
        return asked.stream().anyMatch(a -> a.contains("unable to find a path"));
    }

    @Test
    @Timeout(400)
    void aShipSailsToAnUnexploredTile() throws Exception {
        startGame(true);
        final Unit ship = client.getClient().getMyPlayer().getUnits().filter(Unit::isNaval).findFirst().get();
        final Tile start = truth().getTile(ship.getTile().getX(), ship.getTile().getY());
        final Tile to = start.getSurroundingTiles(6, 14).stream()
            .filter(t -> !t.isLand() && t.getContiguity() == start.getContiguity() && remote(t, 1)
                && unexploredAround(t, 2)).findFirst().orElse(null);
        assertNotNull(to, "open sea the player has not seen");

        final String path = client.getCommands().pathTo(ship.getId(), to.getX(), to.getY());
        assertTrue(path.startsWith("[[" + start.getX() + "," + start.getY() + ","), path);
        assertTrue(path.matches(".*\\[" + to.getX() + "," + to.getY() + ",\\d+\\]\\]"), path);

        sendAndPlay(ship, clientTile(to), 20);
        assertEquals(clientTile(to), ship.getTile(), () -> "the ship arrived; asked " + asked);
    }

    @Test
    @Timeout(400)
    void aScoutCrossesUnexploredLand() throws Exception {
        startGame(true);
        final Tile[] way = pair((a, b) -> b.isLand() && openLand(a, b));
        assertNotNull(way, "two tiles of a land nobody has seen");
        final Unit scout = addScout(way[0]);
        final Tile to = clientTile(way[1]);
        assertFalse(to.isExplored(), "the scout does not see its destination yet");
        assertNotEquals("null", client.getCommands().pathTo(scout.getId(), to.getX(), to.getY()), "the preview");

        sendAndPlay(scout, to, 20);
        assertEquals(to, scout.getTile(), () -> "the scout arrived; asked " + asked);
    }

    /** The scout neither walks on along the coast nor keeps its orders. */
    @Test
    @Timeout(400)
    void aScoutSentToWhatTurnsOutToBeSeaStopsAndWaitsForOrders() throws Exception {
        startGame(true);
        final Tile[] way = pair((a, b) -> !b.isLand());
        assertNotNull(way, "land nobody has seen, with sea some way off");
        final Unit scout = addScout(way[0]);
        final int planned = steps(client.getCommands().pathTo(scout.getId(), way[1].getX(), way[1].getY()));

        sendAndPlay(scout, clientTile(way[1]), 20);
        assertTrue(scout.getTile().isLand(), "the scout stays on land: " + scout.getTile());
        assertTrue(moves.get() <= planned + 4, () -> moves.get() + " moves, of a way of " + planned);
        assertFalse(toldItCannot(), () -> "no message window: " + asked);
    }

    /** A ship that meets land on its way stops there, though there may be a way round. */
    @Test
    @Timeout(400)
    void aShipThatMeetsLandClearsItsRoute() throws Exception {
        startGame(true);
        final Unit ship = client.getClient().getMyPlayer().getUnits().filter(Unit::isNaval).findFirst().get();
        final Tile start = ship.getTile();
        // Due west, beyond the first land.
        Tile to = null;
        for (int x = start.getX() - 1; x >= 0; x--) {
            final Tile t = truth().getTile(x, start.getY());
            if (t.isLand()) to = truth().getTile(Math.max(0, x - 8), start.getY());
            if (to != null) break;
        }
        assertNotNull(to, "land to the west");
        final int planned = steps(client.getCommands().pathTo(ship.getId(), to.getX(), to.getY()));
        sendAndPlay(ship, clientTile(to), 20);
        assertNotEquals(clientTile(to), ship.getTile());
        assertTrue(moves.get() <= planned + 4, () -> moves.get() + " moves, of a way of " + planned);
    }

    /** How many moves a path as MapJson.path writes it has. */
    private static int steps(String path) {
        return path.split("\\],\\[").length - 1;
    }

    @Test
    @Timeout(240)
    void thereIsNoWayToAnUnexploredTileThatKnownSeaShutsOff() throws Exception {
        startGame(true);
        final Tile[] way = pair((a, b) -> !b.isLand()
            && b.getSurroundingTiles(1, 1).stream().noneMatch(Tile::isLand));
        assertNotNull(way, "a sea tile with sea all round it");
        final Unit scout = addScout(way[0]);
        client.debugApplied(server.debug("{\"action\":\"revealMap\",\"reveal\":true}"));
        final Tile to = clientTile(way[1]);
        eventually("the map explored", () -> client.getGame().getMap().getTileSet(t -> !t.isExplored()).isEmpty());
        // The one tile left unexplored has known sea all round it.
        to.setType(null);

        final Commands commands = client.getCommands();
        assertEquals("null", commands.pathTo(scout.getId(), to.getX(), to.getY()));
        assertFalse(commands.goTo(scout.getId(), to.getX(), to.getY()));
        assertNull(scout.getDestination());
        assertEquals(clientTile(way[0]), scout.getTile());
    }

    @Test
    @Timeout(240)
    void aRightClickOnAnUnexploredTileOffersOnlyGoTo() throws Exception {
        startGame(true);
        final Unit ship = client.getClient().getMyPlayer().getUnits().filter(Unit::isNaval).findFirst().get();
        client.getClient().getGUI().changeView(ship, false);
        final Tile to = ship.getTile().getSurroundingTiles(1, 14).stream()
            .filter(t -> !t.isExplored()).findFirst().get();
        final String menu = client.getMenus().tile(to.getX(), to.getY());
        assertTrue(menu.contains("\"goto:" + to.getX() + "," + to.getY() + "\""), menu);
        assertFalse(menu.contains("\"tile:"), "nothing is known of the tile: " + menu);
    }

    /** The region naming dialog is asked on a thread of its own, after the move that discovers the region. */
    @Test
    @Timeout(400)
    void theUnitWaitsWhileADialogTheWayBroughtUpIsOpen() throws Exception {
        startGame(true);
        final Tile[] way = pair((a, b) -> b.isLand() && openLand(a, b));
        final Unit scout = addScout(way[0]);
        final Tile to = clientTile(way[1]);
        hold = "You have discovered";
        goTo(scout, to);
        eventually("a region to name", () -> heldQuestion != null);
        final Tile stands = scout.getTile();
        final int moves = scout.getMovesLeft();
        assertTrue(moves > 0, "the scout could go on");
        // Other commands, and the work of other threads, do not send it on either.
        send(() -> client.getCommands().exploreOn()).get(60, TimeUnit.SECONDS);
        client.getClient().getGUI().resumeExpeditions();
        Thread.sleep(1500);
        assertEquals(stands, scout.getTile(), () -> "the scout waits for the open dialog; asked " + asked);
        assertEquals(to, scout.getDestination(), "with its orders");

        hold = null;
        client.answer(heldQuestion, null);
        eventually("the scout goes on once it is answered", () -> scout.getTile() != stands);
        eventually("it uses its moves", () -> !goesOn(scout));
    }

    /** A soldier, who could attack, sent blindly to where a native brave stands. */
    @Test
    @Timeout(400)
    void aUnitDoesNotAttackWhomItFindsAtItsDestination() throws Exception {
        startGame();
        final Tile[] way = pair((a, b) -> b.isLand() && openLand(a, b));
        final ServerPlayer natives = (ServerPlayer)server.getGame().getLiveNativePlayerList().get(0);
        final Unit dragoon = addUnit("model.unit.veteranSoldier", "model.role.dragoon", way[0]);
        assertTrue(dragoon.isOffensiveUnit(), "a unit that can attack");
        final ServerUnit brave = new ServerUnit(server.getGame(), way[1], natives,
            server.getGame().getSpecification().getUnitType("model.unit.brave"));
        final Tile to = clientTile(way[1]);
        assertFalse(to.isExplored(), "the player does not know of the brave");

        goTo(dragoon, to);
        for (int i = 0; i < 20 && dragoon.getDestination() != null; i++) {
            // The brave stays where it is.
            brave.setLocation(way[1]);
            for (int w = 0; w < 100 && goesOn(dragoon); w++) Thread.sleep(20);
            if (dragoon.getDestination() == null) break;
            endTurn();
            send(() -> client.getCommands().executeGotoOrders()).get(60, TimeUnit.SECONDS);
        }
        assertNull(dragoon.getDestination(), () -> "it needs new orders: at " + dragoon.getTile() + "; asked " + asked);
        assertFalse(asked.stream().anyMatch(a -> a.startsWith("confirm:") && a.toLowerCase().contains("attack")
                || a.startsWith("preCombat")), () -> "nobody is attacked: " + asked);
        assertFalse(brave.isDisposed(), "the brave lives");
    }

    /** A scout sent blindly to what is a native village meets its people, then asks what to do there. */
    @Test
    @Timeout(400)
    void aScoutThatFindsAVillageAtItsDestinationAsksWhatToDoThere() throws Exception {
        startGame();
        Tile[] way = null;
        for (Tile from : truth().getTileList(t -> t.isLand() && remote(t, 1) && unexploredAround(t, 4))) {
            for (Tile to : from.getSurroundingTiles(5, 7)) {
                if (!(to.getSettlement() instanceof IndianSettlement) || clientTile(to).isExplored()) continue;
                if (openLand(from, to)) way = new Tile[] { from, to };
            }
            if (way != null) break;
        }
        assertNotNull(way, "a village some way off");
        final Unit scout = addScout(way[0]);
        sendAndPlay(scout, clientTile(way[1]), 20);
        eventually("the choice of what to do there",
            () -> asked.stream().anyMatch(a -> a.startsWith("choice:") && a.contains("chief")));
    }

    /**
     * The threads that handle the server's messages carry out the Go To
     * orders too. In the browser one can run only while another waits, for
     * the server's answer to a move, say: here it finds the unit being moved.
     */
    @Test
    @Timeout(400)
    void anotherThreadLeavesAUnitAloneThatIsWaitingForTheServer() throws Exception {
        startGame(true);
        final Tile[] way = pair((a, b) -> b.isLand() && openLand(a, b));
        final Unit scout = addScout(way[0]);
        final Tile to = clientTile(way[1]);
        // The order is given, but the server does not answer the first move yet.
        slowMove = new CountDownLatch(1);
        final Future<?> command = send(() -> client.getCommands().goTo(scout.getId(), to.getX(), to.getY()));
        eventually("the first move is sent", () -> moves.get() == 1);

        final Thread other = new Thread(client.getClient().getInGameController()::executeGotoOrders, "gotos");
        other.start();
        // It must not try the unit again and again either: in the browser the first thread would never go on.
        other.join(5_000);
        final boolean done = !other.isAlive();
        final int sent = moves.get();
        slowMove.countDown();
        assertTrue(done, "the other thread does not wait for the unit");
        assertEquals(1, sent, "nor does it move the unit as well");
        command.get(60, TimeUnit.SECONDS);

        playOn(scout, 20);
        assertEquals(to, scout.getTile(), () -> "the scout arrived; asked " + asked);
        assertEquals(List.of(), FirstTurn.reported(), "nothing failed");
    }

    /** A tile straight out from the ship, over sea the player has not seen. */
    private Tile farSea(Tile start, int distance) {
        return start.getSurroundingTiles(distance, distance).stream()
            .filter(t -> !clientTile(t).isExplored()
                && start.getSurroundingTiles(1, distance).stream().noneMatch(n -> n.isLand()
                    && start.getDistanceTo(n) + n.getDistanceTo(t) <= distance + 4))
            .findFirst().orElse(null);
    }

    /** The server's tile so many moves along a path as MapJson.path writes it. */
    private Tile tileOn(String path, int move) {
        final String[] at = path.replaceAll("^\\[\\[|\\]\\]$", "").split("\\],\\[")[move].split(",");
        return truth().getTile(Integer.parseInt(at[0]), Integer.parseInt(at[1]));
    }

    private void makeLand(Tile t) {
        t.setType(server.getGame().getSpecification().getTileType("model.tile.grassland"));
    }

    @Test
    @Timeout(400)
    void aShipStepsRoundASmallIsland() throws Exception {
        startGame(true);
        final Unit ship = client.getClient().getMyPlayer().getUnits().filter(Unit::isNaval).findFirst().get();
        final Tile start = truth().getTile(ship.getTile().getX(), ship.getTile().getY());
        final Tile to = farSea(start, 9);
        assertNotNull(to, "open sea");
        final String path = client.getCommands().pathTo(ship.getId(), to.getX(), to.getY());
        makeLand(tileOn(path, 5));

        sendAndPlay(ship, clientTile(to), 20);
        assertEquals(clientTile(to), ship.getTile(), "the ship arrived");
        assertTrue(moves.get() <= steps(path) + 4, () -> moves.get() + " moves for " + path);
    }

    @Test
    @Timeout(400)
    void aShipDoesNotSailAlongALongCoast() throws Exception {
        startGame(true);
        final Unit ship = client.getClient().getMyPlayer().getUnits().filter(Unit::isNaval).findFirst().get();
        final Tile start = truth().getTile(ship.getTile().getX(), ship.getTile().getY());
        final Tile to = farSea(start, 12);
        assertNotNull(to, "open sea");
        // A coast all round the ship, five moves out.
        for (Tile t : start.getSurroundingTiles(5, 5)) makeLand(t);

        sendAndPlay(ship, clientTile(to), 20);
        assertTrue(ship.getTile().getDistanceTo(clientTile(start)) < 5, "the ship stays off the land");
        assertTrue(moves.get() <= 8, () -> "it gives up soon: " + moves.get() + " moves");
    }

    @Test
    @Timeout(400)
    void aScoutStepsRoundASmallLake() throws Exception {
        startGame(true);
        final Tile[] way = pair((a, b) -> b.isLand() && openLand(a, b));
        final Unit scout = addScout(way[0]);
        final Tile to = clientTile(way[1]);
        final String path = client.getCommands().pathTo(scout.getId(), to.getX(), to.getY());
        final Tile lake = tileOn(path, 4);
        assertFalse(clientTile(lake).isExplored(), "the player does not know of the lake");
        lake.setType(server.getGame().getSpecification().getTileType("model.tile.lake"));

        sendAndPlay(scout, to, 20);
        assertEquals(to, scout.getTile(), () -> "the scout arrived; asked " + asked);
        assertTrue(clientTile(lake).isExplored() && !clientTile(lake).isLand(), "past the lake");
        assertTrue(moves.get() <= steps(path) + 4, () -> moves.get() + " moves for " + path);
    }

    @Test
    @Timeout(400)
    void aUnitStepsRoundAForeignUnitAndDoesNotAttackIt() throws Exception {
        startGame();
        final Tile[] way = pair((a, b) -> b.isLand() && openLand(a, b));
        final ServerPlayer natives = (ServerPlayer)server.getGame().getLiveNativePlayerList().get(0);
        final Unit dragoon = addUnit("model.unit.veteranSoldier", "model.role.dragoon", way[0]);
        final Tile to = clientTile(way[1]);
        final String path = client.getCommands().pathTo(dragoon.getId(), to.getX(), to.getY());
        final Tile post = tileOn(path, 4);
        final ServerUnit brave = new ServerUnit(server.getGame(), post, natives,
            server.getGame().getSpecification().getUnitType("model.unit.brave"));

        goTo(dragoon, to);
        for (int i = 0; i < 20 && dragoon.getDestination() != null; i++) {
            brave.setLocation(post); // It stays where it is.
            for (int w = 0; w < 100 && goesOn(dragoon); w++) Thread.sleep(20);
            if (dragoon.getDestination() == null) break;
            endTurn();
            send(() -> client.getCommands().executeGotoOrders()).get(60, TimeUnit.SECONDS);
        }
        assertFalse(asked.stream().anyMatch(a -> a.startsWith("confirm:") && a.toLowerCase().contains("attack")
                || a.startsWith("preCombat")), () -> "nobody is attacked: " + asked);
        assertFalse(brave.isDisposed(), "the brave lives");
        assertEquals(to, dragoon.getTile(), () -> "the dragoon went round; asked " + asked);
    }
}
