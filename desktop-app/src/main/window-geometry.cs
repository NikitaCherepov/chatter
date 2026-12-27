// Event-driven Win32 geometry. Sample only the primary mouse button and cursor during an active desktop drag.
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class WindowGeometry {
    struct Rect { public int left, top, right, bottom; }
    delegate bool Visit(IntPtr hwnd, IntPtr param);
    delegate void Changed(IntPtr hook, uint type, IntPtr hwnd, int obj, int child, uint thread, uint time);
    [DllImport("user32")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32")] static extern bool SetProcessDPIAware();
    [DllImport("user32")] static extern bool EnumWindows(Visit visit, IntPtr param);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32")] static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32")] static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    [DllImport("user32")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32")] static extern IntPtr GetShellWindow();
    [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flag);
    [DllImport("user32")] static extern IntPtr WindowFromPoint(System.Drawing.Point point);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint process);
    [DllImport("user32")] static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr mod, Changed callback, uint process, uint thread, uint flags);
    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out Rect rect, int size);
    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);
    static readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 16 };
    static readonly Changed handler = OnChange;
    static string previous;
    static void OnChange(IntPtr hook, uint type, IntPtr hwnd, int obj, int child, uint thread, uint time) {
        if (type >= 0x8000 && (obj != 0 || child != 0 || (type != 0x8001 && GetAncestor(hwnd, 2) != hwnd))) return;
        if (!timer.Enabled) timer.Start();
    }
    static bool ReadFrame(IntPtr h, IntPtr desktop, out Rect frame) {
        frame = new Rect();
        if (h == desktop || !IsWindowVisible(h) || (GetWindowLong(h, -20) & 0x80) != 0) return false;
        int cloaked;
        if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return false;
        return DwmGetWindowAttribute(h, 9, out frame, 16) == 0;
    }
    static bool ControlWindow(IntPtr h, uint pid, string action, int x, int y) {
        const int Caption = 0xC00000, ThickFrame = 0x40000, MinimizeBox = 0x20000, MaximizeBox = 0x10000;
        uint owner;
        Rect frame, rect;
        if (GetAncestor(h, 2) != h || !ReadFrame(h, GetShellWindow(), out frame) ||
            !IsWindowEnabled(h) || GetWindowThreadProcessId(h, out owner) == 0 || owner != pid) return false;
        int style = GetWindowLong(h, -16);
        if ((style & Caption) != Caption && (style & ThickFrame) == 0) return false;
        bool minimized = IsIconic(h), maximized = IsZoomed(h);
        if (action == "restore")
            return (minimized || maximized) && ShowWindowAsync(h, 9); // SW_RESTORE
        if (action == "maximize")
            return !maximized && (style & MaximizeBox) != 0 && ShowWindowAsync(h, 3); // SW_SHOWMAXIMIZED
        if (minimized) return false;
        if (action == "minimize")
            return (style & MinimizeBox) != 0 && ShowWindowAsync(h, 7); // SW_SHOWMINNOACTIVE
        if (maximized || !GetWindowRect(h, out rect)) return false;
        // Match world.windows()'s visible DWM frame, excluding invisible resize borders.
        const uint NoSize = 1, NoMove = 2, NoZOrder = 4, NoActivate = 0x10, NoOwnerZOrder = 0x200, AsyncWindowPos = 0x4000;
        const uint flags = NoZOrder | NoActivate | NoOwnerZOrder | AsyncWindowPos;
        if (action == "resize") {
            if ((style & ThickFrame) == 0 || x <= 0 || y <= 0) return false;
            int width = x + (rect.right - rect.left) - (frame.right - frame.left);
            int height = y + (rect.bottom - rect.top) - (frame.bottom - frame.top);
            return SetWindowPos(h, IntPtr.Zero, 0, 0, width, height, flags | NoMove);
        }
        return action == "move" && SetWindowPos(h, IntPtr.Zero, x + rect.left - frame.left,
            y + rect.top - frame.top, 0, 0, flags | NoSize);
    }
    static void Command(string line) {
        int id, x, y;
        uint handle, pid;
        if (int.TryParse(line, out id)) { TrackDrag(id); return; }
        var parts = line.Split(':');
        if (parts.Length != 6 || !int.TryParse(parts[0], out id) || !uint.TryParse(parts[2], out handle) ||
            !uint.TryParse(parts[3], out pid) || !int.TryParse(parts[4], out x) || !int.TryParse(parts[5], out y)) return;
        bool accepted = ControlWindow(new IntPtr(unchecked((int)handle)), pid, parts[1], x, y);
        Console.WriteLine("window:{0}:{1}", id, accepted ? 1 : 0);
    }
    static void Snapshot() {
        timer.Stop();
        var output = new StringBuilder();
        var desktop = GetShellWindow();
        EnumWindows(delegate(IntPtr h, IntPtr unused) {
            Rect r;
            if (!ReadFrame(h, desktop, out r)) return true;
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            // Transparent click-through overlays contribute to native z order
            // (including our own widget hosts), but are not landing surfaces.
            const int passiveLayer = 0x80000 | 0x20 | 0x8000000; // LAYERED | TRANSPARENT | NOACTIVATE
            bool overlay = (GetWindowLong(h, -20) & passiveLayer) == passiveLayer;
            output.Append(unchecked((uint)h.ToInt64())).Append(',').Append(pid).Append(',')
                .Append(r.left).Append(',').Append(r.top).Append(',').Append(r.right-r.left).Append(',')
                .Append(r.bottom-r.top).Append(',').Append(overlay ? 3 : IsIconic(h) ? 1 : IsZoomed(h) ? 2 : 0).Append(';');
            return output.Length < 65536;
        }, IntPtr.Zero);
        string line = output.ToString();
        if (line != previous) { Console.WriteLine(line); previous = line; }
    }
    [DllImport("user32")] static extern short GetAsyncKeyState(int key);
    static readonly System.Windows.Forms.Timer dragTimer = new System.Windows.Forms.Timer { Interval = 16 };
    static int dragId, primaryKey, lastX, lastY;
    static void SampleDrag() {
        bool held = GetAsyncKeyState(primaryKey) < 0;
        var point = Cursor.Position;
        if (held && dragTimer.Enabled && point.X == lastX && point.Y == lastY) return;
        lastX = point.X;
        lastY = point.Y;
        // A quick click may already be over before the first sample. Leave it to Chromium.
        var phase = held ? "held" : dragTimer.Enabled ? "up" : "idle";
        Console.WriteLine("drag:{0}:{1}:{2}:{3}", dragId, phase, point.X, point.Y);
        if (held) dragTimer.Start(); else dragTimer.Stop();
    }
    static void TrackDrag(int id) {
        dragTimer.Stop();
        if (id <= 0) return;
        dragId = id;
        primaryKey = SystemInformation.MouseButtonsSwapped ? 2 : 1;
        SampleDrag();
    }
    static void Main(string[] args) {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
        // A widget drop only needs a yes/no hit test, without starting desktop tracking.
        if (args.Length != 0) {
            uint owner;
            int x, y;
            if (args.Length == 4 && args[0] == "--widget-drop" && uint.TryParse(args[1], out owner) &&
                int.TryParse(args[2], out x) && int.TryParse(args[3], out y)) {
                var hit = WindowFromPoint(new System.Drawing.Point(x, y));
                if (hit != IntPtr.Zero && unchecked((uint)GetAncestor(hit, 2).ToInt64()) == owner)
                    Console.WriteLine("1");
            }
            return;
        }
        // The child's stdin closes even if the Electron main process exits unexpectedly.
        var dispatcher = new Control();
        dispatcher.CreateControl();
        dragTimer.Tick += delegate { SampleDrag(); };
        new Thread(() => {
            string line;
            while ((line = Console.ReadLine()) != null) {
                dispatcher.BeginInvoke(new Action<string>(Command), line);
            }
            Environment.Exit(0);
        }) { IsBackground = true }.Start();
        timer.Tick += delegate { Snapshot(); };
        foreach (uint ev in new uint[] {3, 11, 0x16, 0x17, 0x8001, 0x8002, 0x8003, 0x8004, 0x800B, 0x8017, 0x8018})
            SetWinEventHook(ev, ev, IntPtr.Zero, handler, 0, 0, 2);
        Snapshot();
        Application.Run();
    }
}
