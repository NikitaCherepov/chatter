using System;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Web.Script.Serialization;
using System.Windows.Automation;

// Separate --uia process. A stalled provider must not block the window or pointer event loop.
static partial class WindowGeometry {
    static bool AutomationFrame(IntPtr h, uint pid, out Rect frame) {
        uint owner;
        return ReadFrame(h, GetShellWindow(), out frame) && !IsIconic(h) &&
            GetAncestor(h, 2) == h && GetWindowThreadProcessId(h, out owner) != 0 && owner == pid;
    }

    static List<object> ReadControls(IntPtr h, uint pid, Dictionary<ControlType, string> roles,
                                     Condition filter, CacheRequest cache, SHA256 hash) {
        Rect frame, after;
        if (!AutomationFrame(h, pid, out frame)) return null;
        var root = AutomationElement.FromHandle(h);
        AutomationElementCollection matches;
        using (cache.Activate()) matches = root.FindAll(TreeScope.Descendants, filter);
        var items = new List<object>();
        var seen = new HashSet<string>();
        foreach (AutomationElement element in matches) {
            var info = element.Cached;
            string role;
            if (info.IsOffscreen || !roles.TryGetValue(info.ControlType, out role)) continue;
            var bounds = info.BoundingRectangle;
            if (bounds.IsEmpty) continue;
            double left = Math.Max(frame.left, Math.Floor(bounds.Left));
            double top = Math.Max(frame.top, Math.Floor(bounds.Top));
            double right = Math.Min(frame.right, Math.Ceiling(bounds.Right));
            double bottom = Math.Min(frame.bottom, Math.Ceiling(bounds.Bottom));
            if (!(right > left && bottom > top)) continue;
            var runtime = element.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty, true) as int[];
            if (runtime == null || runtime.Length == 0) continue;
            // Do not expose native handles or provider-specific identifiers to extensions.
            var bytes = new byte[runtime.Length * sizeof(int)];
            Buffer.BlockCopy(runtime, 0, bytes, 0, bytes.Length);
            var key = BitConverter.ToString(hash.ComputeHash(bytes), 0, 16).Replace("-", "").ToLowerInvariant();
            if (!seen.Add(key)) continue;
            items.Add(new { key, role, x = left, y = top, width = right - left, height = bottom - top });
            if (items.Count == 256) break;
        }
        // Never attach stale absolute coordinates to a moved or recycled window.
        return AutomationFrame(h, pid, out after) && frame.Equals(after) ? items : null;
    }

    static void RunAutomation() {
        var roles = new Dictionary<ControlType, string> {
            { ControlType.Button, "button" }, { ControlType.TabItem, "tab" },
            { ControlType.ToolBar, "toolbar" }, { ControlType.TreeItem, "treeitem" },
            { ControlType.ListItem, "listitem" }, { ControlType.MenuItem, "menuitem" }
        };
        var conditions = new List<Condition>();
        foreach (var role in roles.Keys)
            conditions.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, role));
        var filter = new OrCondition(conditions.ToArray());
        var cache = new CacheRequest { AutomationElementMode = AutomationElementMode.None };
        cache.Add(AutomationElement.ControlTypeProperty);
        cache.Add(AutomationElement.BoundingRectangleProperty);
        cache.Add(AutomationElement.IsOffscreenProperty);
        cache.Add(AutomationElement.RuntimeIdProperty);
        var json = new JavaScriptSerializer();
        using (var hash = SHA256.Create()) {
            string line;
            while ((line = Console.ReadLine()) != null) {
                var parts = line.Split(' ');
                long id = 0;
                uint handle, pid;
                List<object> items = null;
                if (long.TryParse(parts[0], out id) && parts.Length == 3 && uint.TryParse(parts[1], out handle) &&
                    uint.TryParse(parts[2], out pid)) {
                    try {
                        items = ReadControls(new IntPtr(unchecked((int)handle)), pid, roles, filter, cache, hash);
                    } catch (ElementNotAvailableException) {
                    } catch (System.Runtime.InteropServices.COMException) {
                    } catch (InvalidOperationException) {
                    } catch (UnauthorizedAccessException) {
                    } catch (ArgumentException) {}
                }
                Console.WriteLine(json.Serialize(new { id, ok = items != null, items = items ?? new List<object>() }));
            }
        }
    }
}
