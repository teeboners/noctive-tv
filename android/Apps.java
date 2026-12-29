package noctivetv.nokeyboard;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Looper;
import android.util.Base64;
import android.util.DisplayMetrics;
import java.io.ByteArrayOutputStream;

// Lists the apps the user has installed: package, version, name, and PNG icon, separated by tabs.
// Runs with app_process (like scrcpy), without installing anything. It asks Android rather than the APK because Play Store apps
// come in pieces and many icons are vector drawings.
public class Apps {
    private static final int SIZE = 288; // the visible part of an icon at the highest density: the themes show it big, and it can be zoomed

    public static void main(String[] args) throws Exception {
        Looper.prepareMainLooper();
        Class<?> activityThread = Class.forName("android.app.ActivityThread");
        Object thread = activityThread.getMethod("systemMain").invoke(null);
        Context context = (Context) activityThread.getMethod("getSystemContext").invoke(thread);
        PackageManager pm = context.getPackageManager();
        for (PackageInfo info : pm.getInstalledPackages(0)) {
            ApplicationInfo app = info.applicationInfo;
            if ((app.flags & ApplicationInfo.FLAG_SYSTEM) != 0) continue;
            System.out.println(info.packageName + "\t" + info.versionName + "\t"
                + pm.getApplicationLabel(app).toString().replaceAll("\\s+", " ") + "\t" + png(icon(pm, app)));
        }
        System.exit(0);
    }

    // Android would give the icon for its own density, which is lower
    private static Drawable icon(PackageManager pm, ApplicationInfo app) {
        try {
            return pm.getResourcesForApplication(app).getDrawableForDensity(app.icon, DisplayMetrics.DENSITY_XXXHIGH, null);
        } catch (Exception e) {
            return pm.getApplicationIcon(app); // it has none of its own
        }
    }

    private static String png(Drawable icon) {
        Bitmap bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        icon.setBounds(0, 0, SIZE, SIZE);
        icon.draw(new Canvas(bitmap));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out);
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }
}
