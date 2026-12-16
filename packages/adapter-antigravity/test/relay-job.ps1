# Put one process in a job whose only limit is to kill members when the job
# handle closes, then report whether the process it started is in that job and
# still alive after the handle closes.
param(
  [string]$Node,
  [string]$Worker,
  [string]$Mode,
  [string]$OutFile,
  [string]$ResultFile
)

$ErrorActionPreference = "Stop"

function ConvertTo-WinArg([string]$Argument) {
  if ([string]::IsNullOrEmpty($Argument)) { return '""' }
  if ($Argument -notmatch '[\s"]') { return $Argument }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  $slashes = 0
  foreach ($ch in $Argument.ToCharArray()) {
    if ($ch -eq '\') { $slashes++; continue }
    if ($ch -eq '"') {
      [void]$sb.Append('\', ($slashes * 2 + 1))
      [void]$sb.Append('"')
      $slashes = 0
      continue
    }
    if ($slashes -gt 0) { [void]$sb.Append('\', $slashes); $slashes = 0 }
    [void]$sb.Append($ch)
  }
  if ($slashes -gt 0) { [void]$sb.Append('\', ($slashes * 2)) }
  [void]$sb.Append('"')
  return $sb.ToString()
}

function Write-Result($payload) {
  [IO.File]::WriteAllText($ResultFile, ($payload | ConvertTo-Json -Compress))
}

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public struct AccStartupInfo {
  public int cb;
  public string reserved, desktop, title;
  public int x, y, xSize, ySize, xCountChars, yCountChars, fill, flags;
  public short show, reserved2;
  public IntPtr reserved3, stdIn, stdOut, stdErr;
}
public struct AccProcessInfo {
  public IntPtr process, thread;
  public int pid, tid, error;
}
public static class AccJob {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit,
    uint flags, IntPtr env, string dir, ref AccStartupInfo si, out AccProcessInfo pi);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern IntPtr CreateJobObject(IntPtr sa, string name);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool SetInformationJobObject(IntPtr job, int cls, IntPtr info, uint len);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern uint WaitForSingleObject(IntPtr handle, uint ms);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool GetExitCodeProcess(IntPtr process, out uint code);

  public static AccProcessInfo StartSuspended(string application, string commandLine) {
    var si = new AccStartupInfo();
    si.cb = Marshal.SizeOf(typeof(AccStartupInfo));
    var command = new StringBuilder(32768);
    command.Append(commandLine);
    AccProcessInfo pi;
    if (!CreateProcessW(application, command, IntPtr.Zero, IntPtr.Zero, false, 0x08000004,
        IntPtr.Zero, null, ref si, out pi)) {
      pi = new AccProcessInfo();
      pi.error = Marshal.GetLastWin32Error();
    }
    return pi;
  }
  public static void KillOnClose(IntPtr job) {
    IntPtr buffer = Marshal.AllocHGlobal(144);
    try {
      for (int i = 0; i < 144; i++) Marshal.WriteByte(buffer, i, 0);
      Marshal.WriteInt32(buffer, 16, 0x2000);
      if (!SetInformationJobObject(job, 9, buffer, 144))
        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    } finally { Marshal.FreeHGlobal(buffer); }
  }
  public static bool InJob(int pid, IntPtr job) {
    IntPtr process = OpenProcess(0x1000, false, pid);
    if (process == IntPtr.Zero) return false;
    try {
      bool result;
      if (!IsProcessInJob(process, job, out result)) return false;
      return result;
    } finally { CloseHandle(process); }
  }
  public static bool Alive(int pid) {
    IntPtr process = OpenProcess(0x1000, false, pid);
    if (process == IntPtr.Zero) return false;
    try {
      uint code;
      if (!GetExitCodeProcess(process, out code)) return false;
      return code == 259;
    } finally { CloseHandle(process); }
  }
}
"@

$job = [IntPtr]::Zero
$workerProcess = [IntPtr]::Zero
$workerThread = [IntPtr]::Zero
try {
  $commandLine = @(
    (ConvertTo-WinArg $Node), (ConvertTo-WinArg $Worker), $Mode, (ConvertTo-WinArg $OutFile)
  ) -join " "
  $started = [AccJob]::StartSuspended($Node, $commandLine)
  if ($started.error -ne 0) { throw "create $($started.error)" }
  $workerProcess = $started.process
  $workerThread = $started.thread
  $job = [AccJob]::CreateJobObject([IntPtr]::Zero, $null)
  if ($job -eq [IntPtr]::Zero) { throw "job $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
  [AccJob]::KillOnClose($job)
  if (-not [AccJob]::AssignProcessToJobObject($job, $workerProcess)) {
    throw "assign $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
  }
  if ([AccJob]::ResumeThread($workerThread) -eq [uint32]::MaxValue) {
    throw "resume $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
  }
  if ([AccJob]::WaitForSingleObject($workerProcess, 60000) -ne 0) { throw "worker timed out" }
  $reported = [IO.File]::ReadAllText($OutFile) | ConvertFrom-Json
  $relayPid = [int]$reported.pid
  $inJob = [AccJob]::InJob($relayPid, $job)
  $start = ""
  if ($relayPid -gt 0) {
    $found = Get-CimInstance Win32_Process -Filter "ProcessId=$relayPid" -Property CreationDate -ErrorAction SilentlyContinue
    if ($null -ne $found -and $null -ne $found.CreationDate) { $start = $found.CreationDate.ToFileTimeUtc().ToString() }
  }
  [AccJob]::CloseHandle($job) | Out-Null
  $job = [IntPtr]::Zero
  Start-Sleep -Milliseconds 400
  Write-Result @{ ok = [bool]$reported.ok; pid = $relayPid; inJob = [bool]$inJob; start = $start
    alive = [bool]([AccJob]::Alive($relayPid)); reason = [string]$reported.reason }
} catch {
  if ($job -ne [IntPtr]::Zero) { [AccJob]::CloseHandle($job) | Out-Null }
  Write-Result @{ ok = $false; pid = 0; inJob = $false; alive = $false; reason = $_.Exception.Message }
  exit 1
} finally {
  if ($workerThread -ne [IntPtr]::Zero) { [AccJob]::CloseHandle($workerThread) | Out-Null }
  if ($workerProcess -ne [IntPtr]::Zero) { [AccJob]::CloseHandle($workerProcess) | Out-Null }
}
exit 0
