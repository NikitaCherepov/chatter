// Event-driven Win32 geometry. Sample only the primary mouse button and cursor during an active desktop drag.
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static partial class WindowGeometry {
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
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr prev, string name, string title);
    [DllImport("user32")] static extern IntPtr GetParent(IntPtr hwnd);
    [DllImport("user32")] static extern IntPtr SetParent(IntPtr hwnd, IntPtr parent);
    [DllImport("user32")] static extern int SetWindowLong(IntPtr hwnd, int index, int value);
    [DllImport("user32")] static extern bool ScreenToClient(IntPtr hwnd, ref System.Drawing.Point p);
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
        if ((parts.Length != 6 && parts.Length != 8) || !int.TryParse(parts[0], out id) || !uint.TryParse(parts[2], out handle) ||
            !uint.TryParse(parts[3], out pid) || !int.TryParse(parts[4], out x) || !int.TryParse(parts[5], out y)) return;
        var h = new IntPtr(unchecked((int)handle));
        int width, height;
        bool accepted = parts.Length == 6 ? ControlWindow(h, pid, parts[1], x, y) :
            parts[1] == "wallpaper" && int.TryParse(parts[6], out width) && int.TryParse(parts[7], out height) &&
            Wallpaper(h, pid, x, y, width, height);
        Console.WriteLine("window:{0}:{1}", id, accepted ? 1 : 0);
    }
    [DllImport("user32")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder name, int size);

    // Conservative hint only. Fullscreen browsers and ordinary apps remain interactive.
    static string ForegroundKind(IntPtr h) {
        var name = new StringBuilder(64);
        GetClassName(h, name, name.Capacity);
        switch (name.ToString()) {
            case "sgaWindow":
            case "grcWindow":
            case "UnityWndClass":
            case "UnrealWindow":
            case "Valve001":
                return "1";
            case "WorkerW":
            case "Progman":
                return null; // The desktop itself is not a fullscreen application.
            default:
                return "0";
        }
    }
    [DllImport("kernel32")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32", CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref int length);

    // Keep paths out of the protocol. Base64 preserves Unicode names and delimiters.
    static string AppName(uint pid) {
        IntPtr process = OpenProcess(0x1000, false, pid);
        if (process == IntPtr.Zero) return "";
        try {
            int length = 32768;
            var path = new StringBuilder(length);
            if (!QueryFullProcessImageName(process, 0, path, ref length)) return "";
            return Convert.ToBase64String(Encoding.UTF8.GetBytes(System.IO.Path.GetFileName(path.ToString())));
        } finally { CloseHandle(process); }
    }

    static uint activePid;
    static string activeName;
    static void Snapshot() {
        timer.Stop();
        var output = new StringBuilder();
        var desktop = GetShellWindow();
        var foreground = GetForegroundWindow();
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
                .Append(r.bottom-r.top).Append(',').Append(overlay ? 3 : IsIconic(h) ? 1 : IsZoomed(h) ? 2 : 0);
            if (h == foreground && !overlay) {
                var kind = ForegroundKind(h);
                if (kind != null) {
                    if (activePid != pid) { activeName = AppName(pid); activePid = pid; }
                    output.Append(',').Append(kind).Append(',').Append(activeName);
                }
            }
            output.Append(';');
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
    // Use only an existing Explorer backdrop behind the desktop icons. Never
    // create shell layers, change the system wallpaper, or move Explorer itself.
    static bool Wallpaper(IntPtr h, uint owner, int x, int y, int width, int height) {
        uint pid, shell;
        if (width <= 0 || height <= 0 || GetWindowThreadProcessId(h, out pid) == 0 || pid != owner ||
            GetWindowThreadProcessId(GetShellWindow(), out shell) == 0 || shell == owner) return false;
        const int NoActivate = 0x08000000, Transparent = 0x20;
        if ((GetWindowLong(h, -20) & (NoActivate | Transparent)) != (NoActivate | Transparent)) return false;
        bool icons = false;
        IntPtr layer = IntPtr.Zero;
        while ((layer = FindWindowEx(IntPtr.Zero, layer, "WorkerW", null)) != IntPtr.Zero) {
            if (!IsWindowVisible(layer) || GetWindowThreadProcessId(layer, out pid) == 0 || pid != shell) continue;
            if (FindWindowEx(layer, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero) {
                icons = true;
                continue;
            }
            if (!icons) continue;
            var origin = new System.Drawing.Point(x, y);
            if (!ScreenToClient(layer, ref origin)) return false;
            if (GetParent(h) != layer) {
                // WS_CHILD instead of WS_POPUP. This is our hidden, unfocusable portal.
                if (IsWindowVisible(h)) return false;
                SetWindowLong(h, -16, (GetWindowLong(h, -16) & 0x7fffffff) | 0x40000000);
                SetParent(h, layer);
                if (GetParent(h) != layer) return false;
            }
            return SetWindowPos(h, IntPtr.Zero, origin.X, origin.Y, width, height, 0x10 | 0x20);
        }
        return false;
    }

    static void Main(string[] args) {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
        if (args.Length == 1 && args[0] == "--uia") { RunAutomation(); return; }
        if (args.Length == 1 && args[0] == "--apps") {
            var seen = new System.Collections.Generic.HashSet<uint>();
            var desktop = GetShellWindow();
            EnumWindows(delegate(IntPtr h, IntPtr unused) {
                Rect frame;
                uint pid;
                if (ReadFrame(h, desktop, out frame)) {
                    GetWindowThreadProcessId(h, out pid);
                    if (seen.Add(pid)) Console.WriteLine(AppName(pid));
                }
                return true;
            }, IntPtr.Zero);
            return;
        }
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
