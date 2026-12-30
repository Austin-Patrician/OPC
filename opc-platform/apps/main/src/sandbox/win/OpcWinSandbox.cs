using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;

namespace OpcWinSandbox
{
    /// <summary>
    /// Windows NT kernel write-isolation launcher for Buddy's task workspaces.
    ///
    /// Runs a child process tree under CreateRestrictedToken(WRITE_RESTRICTED | DISABLE_MAX_PRIVILEGE)
    /// restricted to a deterministic per-workspace NT SID (S-1-5-21-...), granting
    /// inherited write permissions ONLY on the designated workspace directory (including workspace\.tmp).
    /// Requires zero administrator privileges and zero UAC elevation.
    ///
    /// Usage:
    ///   opc-win-sandbox.exe --workspace <absWorkspace> --cwd <absCwd> -- <program> [args...]
    /// </summary>
    internal static class Program
    {
        private const uint TOKEN_ASSIGN_PRIMARY = 0x0001;
        private const uint TOKEN_DUPLICATE = 0x0002;
        private const uint TOKEN_QUERY = 0x0008;
        private const uint TOKEN_ADJUST_DEFAULT = 0x0080;

        private const int TokenDefaultDacl = 6;
        private const int TokenLogonSid = 28;
        private const int TokenGroups = 2;
        private const uint SE_GROUP_LOGON_ID = 0xC0000000;
        private const uint GENERIC_ALL = 0x10000000;

        private const uint DISABLE_MAX_PRIVILEGE = 0x1;
        private const uint WRITE_RESTRICTED = 0x8;

        private const uint CREATE_SUSPENDED = 0x00000004;
        private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;

        private const int STARTF_USESHOWWINDOW = 0x00000001;
        private const int STARTF_USESTDHANDLES = 0x00000100;
        private const short SW_HIDE = 0;
        private const int STD_INPUT_HANDLE = -10;
        private const int STD_OUTPUT_HANDLE = -11;
        private const int STD_ERROR_HANDLE = -12;
        private const uint HANDLE_FLAG_INHERIT = 0x00000001;

        private const int JobObjectExtendedLimitInformation = 9;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
        private const uint INFINITE = 0xFFFFFFFF;

        [StructLayout(LayoutKind.Sequential)]
        private struct SID_AND_ATTRIBUTES
        {
            public IntPtr Sid;
            public uint Attributes;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct STARTUPINFOW
        {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX;
            public int dwY;
            public int dwXSize;
            public int dwYSize;
            public int dwXCountChars;
            public int dwYCountChars;
            public int dwFillAttribute;
            public int dwFlags;
            public short wShowWindow;
            public short cbReserved2;
            public IntPtr lpReserved2;
            public IntPtr hStdInput;
            public IntPtr hStdOutput;
            public IntPtr hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION
        {
            public IntPtr hProcess;
            public IntPtr hThread;
            public int dwProcessId;
            public int dwThreadId;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GetCurrentProcess();

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GetStdHandle(int nStdHandle);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetHandleInformation(IntPtr hObject, uint dwMask, uint dwFlags);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint ResumeThread(IntPtr hThread);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateJobObjectW(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetInformationJobObject(
            IntPtr hJob,
            int infoType,
            ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION lpJobObjectInfo,
            uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool OpenProcessToken(
            IntPtr ProcessHandle,
            uint DesiredAccess,
            out IntPtr TokenHandle);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool GetTokenInformation(
            IntPtr TokenHandle,
            int TokenInformationClass,
            IntPtr TokenInformation,
            uint TokenInformationLength,
            out uint ReturnLength);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool SetTokenInformation(
            IntPtr TokenHandle,
            int TokenInformationClass,
            IntPtr TokenInformation,
            uint TokenInformationLength);

        [StructLayout(LayoutKind.Sequential)]
        private struct TOKEN_DEFAULT_DACL
        {
            public IntPtr DefaultDacl;
        }

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool CreateRestrictedToken(
            IntPtr ExistingTokenHandle,
            uint Flags,
            uint DisableSidCount,
            IntPtr SidsToDisable,
            uint DeletePrivilegeCount,
            IntPtr PrivilegesToDelete,
            uint RestrictedSidCount,
            [In] SID_AND_ATTRIBUTES[] SidsToRestrict,
            out IntPtr NewTokenHandle);

        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateProcessAsUserW(
            IntPtr hToken,
            string lpApplicationName,
            StringBuilder lpCommandLine,
            IntPtr lpProcessAttributes,
            IntPtr lpThreadAttributes,
            bool bInheritHandles,
            uint dwCreationFlags,
            IntPtr lpEnvironment,
            string lpCurrentDirectory,
            ref STARTUPINFOW lpStartupInfo,
            out PROCESS_INFORMATION lpProcessInformation);

        private static int Main(string[] args)
        {
            try
            {
                string workspace = null;
                string cwd = null;
                int separatorIndex = -1;

                for (int i = 0; i < args.Length; i++)
                {
                    if (args[i] == "--")
                    {
                        separatorIndex = i;
                        break;
                    }
                    if (args[i] == "--workspace" && i + 1 < args.Length)
                    {
                        workspace = args[++i];
                        continue;
                    }
                    if (args[i] == "--cwd" && i + 1 < args.Length)
                    {
                        cwd = args[++i];
                        continue;
                    }
                    Console.Error.WriteLine("opc-win-sandbox: unknown argument: " + args[i]);
                    return 126;
                }

                if (string.IsNullOrEmpty(workspace) || separatorIndex < 0 || separatorIndex + 1 >= args.Length)
                {
                    Console.Error.WriteLine("Usage: opc-win-sandbox --workspace <dir> [--cwd <dir>] -- <program> [args...]");
                    return 126;
                }

                string fullWorkspace = Path.GetFullPath(workspace).TrimEnd('\\');
                if (fullWorkspace.Length == 2 && fullWorkspace[1] == ':')
                {
                    // Never allow an entire drive root (e.g. C:\) as a writable workspace.
                    Console.Error.WriteLine("opc-win-sandbox: refusing drive root as workspace: " + workspace);
                    return 126;
                }

                Directory.CreateDirectory(fullWorkspace);

                string fullCwd = string.IsNullOrEmpty(cwd)
                    ? fullWorkspace
                    : Path.GetFullPath(cwd);
                if (!Directory.Exists(fullCwd))
                {
                    Console.Error.WriteLine("opc-win-sandbox: working directory does not exist: " + fullCwd);
                    return 126;
                }

                SecurityIdentifier capabilitySid = DeriveWorkspaceCapabilitySid(fullWorkspace);
                EnsureWorkspaceAcl(fullWorkspace, capabilitySid);

                string tmpDir = Path.Combine(fullWorkspace, ".tmp");
                Directory.CreateDirectory(tmpDir);

                string program = args[separatorIndex + 1];
                int childArgCount = args.Length - (separatorIndex + 2);
                string[] childArgs = new string[childArgCount];
                Array.Copy(args, separatorIndex + 2, childArgs, 0, childArgCount);

                return RunSandboxed(fullWorkspace, fullCwd, tmpDir, capabilitySid, program, childArgs);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("opc-win-sandbox: " + ex.Message);
                return 126;
            }
        }

        private static SecurityIdentifier DeriveWorkspaceCapabilitySid(string fullWorkspace)
        {
            string normalized = fullWorkspace.ToLowerInvariant();
            byte[] hash;
            using (var sha = SHA256.Create())
            {
                hash = sha.ComputeHash(Encoding.UTF8.GetBytes("opc.buddy.workspace.v1:" + normalized));
            }
            uint h0 = BitConverter.ToUInt32(hash, 0);
            uint h1 = BitConverter.ToUInt32(hash, 4);
            uint h2 = BitConverter.ToUInt32(hash, 8);
            uint h3 = BitConverter.ToUInt32(hash, 12);
            // Deterministic 128-bit synthetic NT Authority SID scoped strictly to this workspace.
            // Accepted natively by CreateRestrictedToken(WRITE_RESTRICTED) and NTFS DACLs,
            // and never includes Everyone (S-1-1-0) or BUILTIN\Users.
            string sddl = string.Format("S-1-5-21-{0}-{1}-{2}-{3}", h0, h1, h2, h3);
            return new SecurityIdentifier(sddl);
        }

        private static void EnsureWorkspaceAcl(string fullWorkspace, SecurityIdentifier capabilitySid)
        {
            var dirInfo = new DirectoryInfo(fullWorkspace);
            DirectorySecurity security = dirInfo.GetAccessControl(AccessControlSections.Access);
            const InheritanceFlags requiredInherit = InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit;

            foreach (FileSystemAccessRule rule in security.GetAccessRules(true, false, typeof(SecurityIdentifier)))
            {
                if (rule.AccessControlType == AccessControlType.Allow &&
                    rule.IdentityReference.Equals(capabilitySid) &&
                    (rule.FileSystemRights & FileSystemRights.FullControl) == FileSystemRights.FullControl &&
                    (rule.InheritanceFlags & requiredInherit) == requiredInherit)
                {
                    return;
                }
            }

            var grant = new FileSystemAccessRule(
                capabilitySid,
                FileSystemRights.FullControl,
                requiredInherit,
                PropagationFlags.None,
                AccessControlType.Allow);
            security.AddAccessRule(grant);
            dirInfo.SetAccessControl(security);
        }

        private static int RunSandboxed(
            string fullWorkspace,
            string fullCwd,
            string tmpDir,
            SecurityIdentifier capabilitySid,
            string program,
            string[] childArgs)
        {
            byte[] sidBytes = new byte[capabilitySid.BinaryLength];
            capabilitySid.GetBinaryForm(sidBytes, 0);

            IntPtr hProcessToken = IntPtr.Zero;
            IntPtr hRestrictedToken = IntPtr.Zero;
            IntPtr hJob = IntPtr.Zero;
            PROCESS_INFORMATION pi = default(PROCESS_INFORMATION);
            GCHandle sidPin = default(GCHandle);
            GCHandle logonSidPin = default(GCHandle);
            GCHandle worldSidPin = default(GCHandle);
            GCHandle envPin = default(GCHandle);

            try
            {
                if (!OpenProcessToken(
                        GetCurrentProcess(),
                        TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ADJUST_DEFAULT,
                        out hProcessToken))
                {
                    int err = Marshal.GetLastWin32Error();
                    throw new Win32Exception(err, "OpenProcessToken failed (" + err + ")");
                }

                sidPin = GCHandle.Alloc(sidBytes, GCHandleType.Pinned);
                byte[] logonSidBytes = TryGetLogonSidBytes(hProcessToken);
                var worldSid = new SecurityIdentifier(WellKnownSidType.WorldSid, null);
                byte[] worldSidBytes = new byte[worldSid.BinaryLength];
                worldSid.GetBinaryForm(worldSidBytes, 0);
                worldSidPin = GCHandle.Alloc(worldSidBytes, GCHandleType.Pinned);

                var restrictList = new List<SID_AND_ATTRIBUTES>
                {
                    new SID_AND_ATTRIBUTES { Sid = sidPin.AddrOfPinnedObject(), Attributes = 0 },
                    // Allows kernel device objects (\Device\CNG for BCrypt, \Device\Null, CLR)
                    // without granting write access to C:\, user profile, Desktop, Downloads, or System32.
                    new SID_AND_ATTRIBUTES { Sid = worldSidPin.AddrOfPinnedObject(), Attributes = 0 },
                };
                if (logonSidBytes != null)
                {
                    logonSidPin = GCHandle.Alloc(logonSidBytes, GCHandleType.Pinned);
                    restrictList.Add(new SID_AND_ATTRIBUTES { Sid = logonSidPin.AddrOfPinnedObject(), Attributes = 0 });
                }
                SID_AND_ATTRIBUTES[] restrictSids = restrictList.ToArray();

                if (!CreateRestrictedToken(
                        hProcessToken,
                        DISABLE_MAX_PRIVILEGE | WRITE_RESTRICTED,
                        0,
                        IntPtr.Zero,
                        0,
                        IntPtr.Zero,
                        (uint)restrictSids.Length,
                        restrictSids,
                        out hRestrictedToken))
                {
                    int err = Marshal.GetLastWin32Error();
                    throw new Win32Exception(err, "CreateRestrictedToken failed (" + err + ")");
                }

                // Include the workspace SID in the restricted token's Default DACL so kernel objects
                // created by the child process tree (pipes, sections, mutexes, MSYS2/CLR handles) remain
                // accessible to the child itself under WRITE_RESTRICTED.
                TryGrantWorkspaceSidInDefaultDacl(hRestrictedToken, capabilitySid);

                byte[] envBlock = BuildEnvironmentBlock(fullWorkspace, tmpDir);
                envPin = GCHandle.Alloc(envBlock, GCHandleType.Pinned);

                IntPtr hStdIn = GetInheritableStdHandle(STD_INPUT_HANDLE);
                IntPtr hStdOut = GetInheritableStdHandle(STD_OUTPUT_HANDLE);
                IntPtr hStdErr = GetInheritableStdHandle(STD_ERROR_HANDLE);

                var si = new STARTUPINFOW
                {
                    cb = Marshal.SizeOf(typeof(STARTUPINFOW)),
                    dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW,
                    wShowWindow = SW_HIDE,
                    hStdInput = hStdIn,
                    hStdOutput = hStdOut,
                    hStdError = hStdErr,
                };

                string applicationName = HasPathSeparator(program) ? program : null;
                var commandLine = new StringBuilder(BuildCommandLine(program, childArgs));

                // Inherit the parent's hidden console (if any) without allocating a fresh conhost.exe
                // under the restricted token (which fails ConsoleInitialize with 0xC0000142) and without
                // DETACHED_PROCESS (which causes PowerShell ConsoleHost to exit 0 immediately).
                uint creationFlags = CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT;
                if (!CreateProcessAsUserW(
                        hRestrictedToken,
                        applicationName,
                        commandLine,
                        IntPtr.Zero,
                        IntPtr.Zero,
                        true,
                        creationFlags,
                        envPin.AddrOfPinnedObject(),
                        fullCwd,
                        ref si,
                        out pi))
                {
                    int err = Marshal.GetLastWin32Error();
                    throw new Win32Exception(err, "CreateProcessAsUserW failed (" + err + ") for " + program);
                }

                hJob = CreateKillOnCloseJob();
                if (hJob != IntPtr.Zero)
                {
                    AssignProcessToJobObject(hJob, pi.hProcess);
                }

                if (ResumeThread(pi.hThread) == 0xFFFFFFFF)
                {
                    int err = Marshal.GetLastWin32Error();
                    TerminateProcess(pi.hProcess, 1);
                    throw new Win32Exception(err, "ResumeThread failed");
                }

                WaitForSingleObject(pi.hProcess, INFINITE);

                uint exitCode;
                if (!GetExitCodeProcess(pi.hProcess, out exitCode))
                {
                    return 1;
                }
                return unchecked((int)exitCode);
            }
            finally
            {
                if (pi.hThread != IntPtr.Zero) CloseHandle(pi.hThread);
                if (pi.hProcess != IntPtr.Zero) CloseHandle(pi.hProcess);
                if (hJob != IntPtr.Zero) CloseHandle(hJob);
                if (hRestrictedToken != IntPtr.Zero) CloseHandle(hRestrictedToken);
                if (hProcessToken != IntPtr.Zero) CloseHandle(hProcessToken);
                if (envPin.IsAllocated) envPin.Free();
                if (worldSidPin.IsAllocated) worldSidPin.Free();
                if (logonSidPin.IsAllocated) logonSidPin.Free();
                if (sidPin.IsAllocated) sidPin.Free();
            }
        }

        private static void TryGrantWorkspaceSidInDefaultDacl(IntPtr token, SecurityIdentifier capabilitySid)
        {
            uint len = 0;
            GetTokenInformation(token, TokenDefaultDacl, IntPtr.Zero, 0, out len);
            if (len == 0) return;

            IntPtr buf = Marshal.AllocHGlobal((int)len);
            try
            {
                if (!GetTokenInformation(token, TokenDefaultDacl, buf, len, out len)) return;
                var td = (TOKEN_DEFAULT_DACL)Marshal.PtrToStructure(buf, typeof(TOKEN_DEFAULT_DACL));
                if (td.DefaultDacl == IntPtr.Zero) return;

                // Read ACL size from ACL header (offset 2, WORD AclSize).
                short aclSize = Marshal.ReadInt16(td.DefaultDacl, 2);
                if (aclSize <= 0) return;

                byte[] rawAcl = new byte[aclSize];
                Marshal.Copy(td.DefaultDacl, rawAcl, 0, aclSize);
                var dacl = new DiscretionaryAcl(false, false, new RawAcl(rawAcl, 0));
                dacl.AddAccess(AccessControlType.Allow, capabilitySid, unchecked((int)GENERIC_ALL), InheritanceFlags.None, PropagationFlags.None);

                byte[] updatedAcl = new byte[dacl.BinaryLength];
                dacl.GetBinaryForm(updatedAcl, 0);

                GCHandle aclPin = GCHandle.Alloc(updatedAcl, GCHandleType.Pinned);
                IntPtr tdBuf = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(TOKEN_DEFAULT_DACL)));
                try
                {
                    var next = new TOKEN_DEFAULT_DACL { DefaultDacl = aclPin.AddrOfPinnedObject() };
                    Marshal.StructureToPtr(next, tdBuf, false);
                    SetTokenInformation(token, TokenDefaultDacl, tdBuf, (uint)Marshal.SizeOf(typeof(TOKEN_DEFAULT_DACL)));
                }
                finally
                {
                    Marshal.FreeHGlobal(tdBuf);
                    aclPin.Free();
                }
            }
            catch
            {
                // Best-effort; never abort if host policy disallows DefaultDacl mutation.
            }
            finally
            {
                Marshal.FreeHGlobal(buf);
            }
        }

        private static byte[] TryGetLogonSidBytes(IntPtr token)
        {
            byte[] direct = TryReadFirstSidFromGroups(token, TokenLogonSid, false);
            if (direct != null) return direct;
            return TryReadFirstSidFromGroups(token, TokenGroups, true);
        }

        private static byte[] TryReadFirstSidFromGroups(IntPtr token, int infoClass, bool requireLogonFlag)
        {
            uint len = 0;
            GetTokenInformation(token, infoClass, IntPtr.Zero, 0, out len);
            if (len == 0) return null;

            IntPtr buf = Marshal.AllocHGlobal((int)len);
            try
            {
                if (!GetTokenInformation(token, infoClass, buf, len, out len))
                {
                    return null;
                }
                int count = Marshal.ReadInt32(buf);
                int structSize = Marshal.SizeOf(typeof(SID_AND_ATTRIBUTES));
                // TOKEN_GROUPS starts with DWORD GroupCount followed by padding on x64 before SID_AND_ATTRIBUTES[0].
                int arrayOffset = IntPtr.Size;
                for (int i = 0; i < count; i++)
                {
                    IntPtr entryPtr = new IntPtr(buf.ToInt64() + arrayOffset + (long)i * structSize);
                    var entry = (SID_AND_ATTRIBUTES)Marshal.PtrToStructure(entryPtr, typeof(SID_AND_ATTRIBUTES));
                    if (entry.Sid == IntPtr.Zero) continue;
                    if (requireLogonFlag && (entry.Attributes & SE_GROUP_LOGON_ID) != SE_GROUP_LOGON_ID) continue;
                    var sid = new SecurityIdentifier(entry.Sid);
                    byte[] bytes = new byte[sid.BinaryLength];
                    sid.GetBinaryForm(bytes, 0);
                    return bytes;
                }
                return null;
            }
            finally
            {
                Marshal.FreeHGlobal(buf);
            }
        }

        private static IntPtr CreateKillOnCloseJob()
        {
            IntPtr job = CreateJobObjectW(IntPtr.Zero, null);
            if (job == IntPtr.Zero) return IntPtr.Zero;

            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            uint size = (uint)Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, ref info, size))
            {
                CloseHandle(job);
                return IntPtr.Zero;
            }
            return job;
        }

        private static IntPtr GetInheritableStdHandle(int stdHandle)
        {
            IntPtr handle = GetStdHandle(stdHandle);
            if (handle != IntPtr.Zero && handle != new IntPtr(-1))
            {
                SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
            }
            return handle;
        }

        private static byte[] BuildEnvironmentBlock(string fullWorkspace, string tmpDir)
        {
            var merged = new SortedDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (DictionaryEntry entry in Environment.GetEnvironmentVariables())
            {
                string key = entry.Key as string;
                string value = entry.Value as string;
                if (!string.IsNullOrEmpty(key) && value != null)
                {
                    merged[key] = value;
                }
            }

            merged["OPC_WORKSPACE"] = fullWorkspace;
            merged["TEMP"] = tmpDir;
            merged["TMP"] = tmpDir;
            merged["TMPDIR"] = tmpDir;

            var sb = new StringBuilder(4096);
            foreach (KeyValuePair<string, string> kv in merged)
            {
                sb.Append(kv.Key).Append('=').Append(kv.Value).Append('\0');
            }
            sb.Append('\0');
            return Encoding.Unicode.GetBytes(sb.ToString());
        }

        private static bool HasPathSeparator(string value)
        {
            return value.IndexOf('\\') >= 0 || value.IndexOf('/') >= 0;
        }

        private static string BuildCommandLine(string program, string[] childArgs)
        {
            var sb = new StringBuilder();
            sb.Append(QuoteWindowsArg(program));
            for (int i = 0; i < childArgs.Length; i++)
            {
                sb.Append(' ').Append(QuoteWindowsArg(childArgs[i]));
            }
            return sb.ToString();
        }

        /// <summary>
        /// Standard MSVCRT CommandLineToArgvW quoting rules.
        /// </summary>
        private static string QuoteWindowsArg(string arg)
        {
            if (arg == null) return "\"\"";
            if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0)
            {
                return arg;
            }

            var sb = new StringBuilder(arg.Length + 4);
            sb.Append('"');
            int backslashes = 0;
            for (int i = 0; i < arg.Length; i++)
            {
                char ch = arg[i];
                if (ch == '\\')
                {
                    backslashes++;
                }
                else if (ch == '"')
                {
                    sb.Append('\\', backslashes * 2 + 1);
                    sb.Append('"');
                    backslashes = 0;
                }
                else
                {
                    if (backslashes > 0)
                    {
                        sb.Append('\\', backslashes);
                        backslashes = 0;
                    }
                    sb.Append(ch);
                }
            }
            if (backslashes > 0)
            {
                sb.Append('\\', backslashes * 2);
            }
            sb.Append('"');
            return sb.ToString();
        }
    }
}
