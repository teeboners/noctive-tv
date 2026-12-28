package noctivetv.nokeyboard;

import android.app.ActivityManager;
import android.app.Instrumentation;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ChangedPackages;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.media.AudioManager;
import android.media.AudioPlaybackConfiguration;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.KeyEvent;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.List;
import java.util.Scanner;
import org.json.JSONObject;

// Says which app is in front and what it is playing, and moves the playback. Runs with app_process (like scrcpy) for as long as
// Android is on; playback.js is the other end.
// Out, a line of JSON when something changes: {"app", "screen", "home", "sound"} and, if the app reports to Android's media controls,
// {"session", "at", "length", "speed", "actions", "title"}; {"ignored": 85} when the app did nothing with that key; {"apps": true} when
// an app was installed, updated, or removed.
// In, a command per line: play, pause, next, previous, seek <ms>, key <code>, say (everything again). When the input closes, it ends.
public class Playback {
    private static final int STARTED = 2, PAUSED = 3; // AudioPlaybackConfiguration's player states

    private static volatile MediaController session; // the front app's
    private static volatile PlaybackState playback;
    private static volatile MediaMetadata metadata;
    private static volatile String said = "";

    private static final MediaController.Callback FOLLOW = new MediaController.Callback() {
        @Override public void onPlaybackStateChanged(PlaybackState state) { playback = state; }
        @Override public void onMetadataChanged(MediaMetadata data) { metadata = data; }
    };

    public static void main(String[] args) throws Exception {
        Looper.prepareMainLooper();
        Class<?> activityThread = Class.forName("android.app.ActivityThread");
        activityThread.getMethod("initializeMainlineModules").invoke(null); // without this there is no MediaSessionManager
        Object thread = activityThread.getMethod("systemMain").invoke(null);
        final Context context = (Context) activityThread.getMethod("getSystemContext").invoke(thread);
        final Handler main = new Handler(Looper.getMainLooper());
        hearIgnoredKeys(context.getSystemService(MediaSessionManager.class), main);
        new Thread("commands") {
            @Override public void run() { obey(); }
        }.start();
        new Thread("watch") {
            @Override public void run() {
                try {
                    watch(context, main);
                } catch (Exception e) {
                    e.printStackTrace();
                    System.exit(1);
                }
            }
        }.start();
        Looper.loop();
    }

    // Android offers other apps the playback keys that the front one ignores. They stop here: pausing a movie must not start the
    // music of an app in the background. An app with a session still gets them, through Android's media controls.
    private static void hearIgnoredKeys(MediaSessionManager sessions, Handler main) throws Exception {
        Class<?> listener = Class.forName("android.media.session.MediaSessionManager$OnMediaKeyListener");
        Object ears = Proxy.newProxyInstance(Playback.class.getClassLoader(), new Class<?>[] {listener}, new InvocationHandler() {
            @Override public Object invoke(Object self, Method onMediaKey, Object[] args) {
                KeyEvent event = (KeyEvent) args[0];
                if (session != null) return false;
                if (event.getAction() == KeyEvent.ACTION_DOWN) System.out.println("{\"ignored\":" + event.getKeyCode() + "}");
                return true;
            }
        });
        MediaSessionManager.class.getMethod("setOnMediaKeyListener", listener, Handler.class).invoke(sessions, ears, main);
    }

    private static void obey() {
        Instrumentation keys = new Instrumentation();
        for (Scanner in = new Scanner(System.in); in.hasNext();) {
            String command = in.next();
            MediaController now = session;
            if (command.equals("key")) keys.sendKeyDownUpSync(in.nextInt());
            else if (command.equals("say")) said = "";
            else if (command.equals("seek")) {
                long to = in.nextLong();
                if (now != null) now.getTransportControls().seekTo(to);
            } else if (now != null) {
                MediaController.TransportControls controls = now.getTransportControls();
                if (command.equals("play")) controls.play();
                else if (command.equals("pause")) controls.pause();
                else if (command.equals("next")) controls.skipToNext();
                else if (command.equals("previous")) controls.skipToPrevious();
            }
        }
        System.exit(0);
    }

    private static void watch(Context context, Handler main) throws Exception {
        ActivityManager activities = context.getSystemService(ActivityManager.class);
        MediaSessionManager sessions = context.getSystemService(MediaSessionManager.class);
        AudioManager audio = context.getSystemService(AudioManager.class);
        PackageManager packages = context.getPackageManager();
        Method playerUid = AudioPlaybackConfiguration.class.getMethod("getClientUid");
        Method playerState = AudioPlaybackConfiguration.class.getMethod("getPlayerState");
        ComponentName front = null;
        int uid = -1, changes = 0;
        boolean home = false;
        long saidAt = 0, saidPosition = 0;
        float saidSpeed = 0;
        for (int turn = 0;; turn++, SystemClock.sleep(150)) {
            List<ActivityManager.RunningTaskInfo> tasks = activities.getRunningTasks(1);
            ComponentName top = tasks.isEmpty() ? null : tasks.get(0).topActivity;
            if (top == null) continue;
            if (!top.equals(front)) {
                front = top;
                try { uid = packages.getApplicationInfo(top.getPackageName(), 0).uid; } catch (PackageManager.NameNotFoundException e) { uid = -1; }
                // the exact screen, not just its app: Android's fallback home screen belongs to the Settings app
                ResolveInfo start = packages.resolveActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0);
                home = start != null && top.equals(new ComponentName(start.activityInfo.packageName, start.activityInfo.name));
            }

            int sound = 0;
            for (AudioPlaybackConfiguration player : audio.getActivePlaybackConfigurations()) {
                if ((Integer) playerUid.invoke(player) != uid) continue;
                int state = (Integer) playerState.invoke(player);
                if (state == STARTED || state == PAUSED && sound == 0) sound = state;
            }

            follow(sessions.getActiveSessions(null), top.getPackageName(), main);
            PlaybackState state = playback;
            MediaMetadata data = metadata;
            JSONObject news = new JSONObject().put("app", top.getPackageName()).put("screen", top.flattenToShortString()).put("home", home).put("sound", sound);
            long now = SystemClock.elapsedRealtime(), position = 0;
            float speed = 0;
            if (session != null && state != null && state.getState() > PlaybackState.STATE_STOPPED && state.getState() != PlaybackState.STATE_ERROR) {
                if (state.getState() == PlaybackState.STATE_PLAYING) speed = state.getPlaybackSpeed();
                position = state.getPosition() + (long) ((now - state.getLastPositionUpdateTime()) * speed);
                CharSequence title = data == null ? null : data.getDescription().getTitle();
                news.put("session", state.getState()).put("speed", speed).put("actions", state.getActions())
                    .put("length", data == null ? 0 : Math.max(0, data.getLong(MediaMetadata.METADATA_KEY_DURATION))).put("title", title == null ? "" : title.toString());
            }
            boolean jumped = Math.abs(position - saidPosition - (now - saidAt) * saidSpeed) > 900;
            String text = news.toString();
            if (!text.equals(said) || jumped) {
                said = text;
                saidAt = now;
                saidPosition = position;
                saidSpeed = speed;
                System.out.println(news.put("at", position));
            }

            if (turn % 7 == 0) { // about once a second
                ChangedPackages changed = packages.getChangedPackages(changes);
                if (changed == null) continue;
                changes = changed.getSequenceNumber();
                if (turn > 0) System.out.println("{\"apps\":true}");
            }
        }
    }

    // keeps up with the front app's session. Its state and its title arrive by themselves: asking for them every time would also bring
    // the album cover each time
    private static void follow(List<MediaController> all, String app, Handler main) {
        MediaController found = null;
        for (MediaController one : all) if (found == null && one.getPackageName().equals(app)) found = one;
        MediaController before = session;
        if (before == null ? found == null : found != null && found.getSessionToken().equals(before.getSessionToken())) return;
        if (before != null) before.unregisterCallback(FOLLOW);
        playback = found == null ? null : found.getPlaybackState();
        metadata = found == null ? null : found.getMetadata();
        if (found != null) found.registerCallback(FOLLOW, main);
        session = found;
    }
}
