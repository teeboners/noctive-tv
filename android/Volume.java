package noctivetv.nokeyboard;

import android.media.audiofx.LoudnessEnhancer;
import java.util.Scanner;

// Volume boost: raises everything Android plays above its maximum volume. The effect itself compresses whatever would go over,
// so it does not distort. Runs with app_process (like scrcpy): its input takes one number per line, the gain in hundredths of a
// decibel; when the input closes, it ends and the sound goes back to normal.
public class Volume {
    public static void main(String[] args) {
        LoudnessEnhancer booster = new LoudnessEnhancer(0); // 0: the mix of all apps
        System.out.println("ready");
        for (Scanner in = new Scanner(System.in); in.hasNextInt();) {
            int gain = in.nextInt();
            booster.setTargetGain(gain);
            booster.setEnabled(gain > 0);
        }
        System.exit(0);
    }
}
