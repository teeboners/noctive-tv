package noctivetv.nokeyboard;

import android.inputmethodservice.InputMethodService;

// Noctive TV's empty keyboard: Android insists on having an active keyboard, and Google's one for TV pops up on screen
// even with a physical keyboard. This one never shows anything: you type on the PC's keyboard.
public class NoKeyboard extends InputMethodService {
    @Override
    public boolean onEvaluateInputViewShown() {
        return false;
    }

    @Override
    public boolean onEvaluateFullscreenMode() {
        return false;
    }
}
