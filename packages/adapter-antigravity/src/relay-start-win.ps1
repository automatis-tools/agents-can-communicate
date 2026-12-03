# Kept together above 300 lines because the job escape, the stdin handover,
# and the ready-line reasons are one handshake. Splitting them would let one
# side report the other side's failure.
# Start the relay outside the command job that is about to close.
# The endpoint arrives on stdin and is handed to the child on a pipe.
# It is never a command-line argument and never a file.
param(
  [switch]$Helper,
  [string]$Pipe,
  [int]$ServerPid = 0,
  [int64]$DeadlineAt = 0
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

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

function Emit([string]$line) {
  $out = [Console]::OpenStandardOutput()
  $bytes = [Text.Encoding]::UTF8.GetBytes($line + "`n")
  $out.Write($bytes, 0, $bytes.Length)
  $out.Flush()
}

function Failure([string]$reason) {
  '{"ok":false,"reason":"' + $reason + '"}'
}

function Format-ReadyReason([int]$readyMs) {
  $seconds = [decimal]$readyMs / 1000
  $text = $seconds.ToString("0.###", [Globalization.CultureInfo]::InvariantCulture)
  return "no ready line within $text seconds"
}

function Get-Remaining([int64]$Deadline) {
  $left = $Deadline - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if ($left -lt 1) { return 0 }
  if ($left -gt 2147483647) { return 2147483647 }
  return [int]$left
}

function Initialize-PipePeer {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class AccPipePeer {
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool GetNamedPipeClientProcessId(IntPtr pipe, out int client);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool GetNamedPipeServerProcessId(IntPtr pipe, out int server);
  public static int ClientPid(IntPtr pipe) {
    int pid;
    if (!GetNamedPipeClientProcessId(pipe, out pid)) return 0;
    return pid;
  }
  public static int ServerPid(IntPtr pipe) {
    int pid;
    if (!GetNamedPipeServerProcessId(pipe, out pid)) return 0;
    return pid;
  }
}
"@
}

function Read-Exact($stream, [byte[]]$buffer, [int]$count, [int]$timeoutMs) {
  $offset = 0
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while ($offset -lt $count) {
    $left = $timeoutMs - [int]$watch.ElapsedMilliseconds
    if ($left -lt 1) { throw "timeout" }
    $task = $stream.ReadAsync($buffer, $offset, $count - $offset)
    if (-not $task.Wait($left)) { throw "timeout" }
    if ($task.Result -le 0) { throw "pipe closed" }
    $offset += $task.Result
  }
}

function Read-Frame($stream, [int]$timeoutMs) {
  $length = New-Object byte[] 4
  Read-Exact $stream $length 4 $timeoutMs
  $count = [BitConverter]::ToInt32($length, 0)
  if ($count -lt 2 -or $count -gt 8388608) { throw "bad frame" }
  $body = New-Object byte[] $count
  Read-Exact $stream $body $count $timeoutMs
  return [Text.Encoding]::UTF8.GetString($body)
}

function Write-Frame($stream, [string]$text) {
  $body = [Text.Encoding]::UTF8.GetBytes($text)
  if ($body.Length -gt 8388608) { throw "frame too large" }
  $length = [BitConverter]::GetBytes([int]$body.Length)
  $stream.Write($length, 0, 4)
  $stream.Write($body, 0, $body.Length)
  $stream.Flush()
}

function Read-ReadyLine($stream, [int]$timeoutMs) {
  $collected = New-Object System.Collections.Generic.List[byte]
  $one = New-Object byte[] 1
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while ($watch.ElapsedMilliseconds -lt $timeoutMs) {
    $left = $timeoutMs - [int]$watch.ElapsedMilliseconds
    if ($left -lt 1) { break }
    $task = $stream.ReadAsync($one, 0, 1)
    if (-not $task.Wait($left)) { return @{ Kind = "timeout" } }
    if ($task.Result -le 0) { return @{ Kind = "eof" } }
    if ($one[0] -eq 10) { return @{ Kind = "line"; Text = [Text.Encoding]::UTF8.GetString($collected.ToArray()) } }
    if ($one[0] -ne 13) { $collected.Add($one[0]) | Out-Null }
    if ($collected.Count -gt 1000000) { throw "line too long" }
  }
  return @{ Kind = "timeout" }
}

function ConvertTo-EnvMap($envObject) {
  $map = @{}
  if ($null -eq $envObject) { return $map }
  foreach ($property in $envObject.PSObject.Properties) {
    if ($property.Name -and $property.Name -notmatch '=' -and $null -ne $property.Value) {
      $map[$property.Name] = [string]$property.Value
    }
  }
  return $map
}

function Initialize-SpawnType {
  Add-Type -TypeDefinition @"
using System;
using System.Collections;
using System.Runtime.InteropServices;
using System.Text;
public static class AccRelaySpawn {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct STARTUPINFO {
    public int cb;
    public string reserved, desktop, title;
    public int x, y, xSize, ySize, xCountChars, yCountChars, fill, flags;
    public short show, reserved2;
    public IntPtr reserved3, stdIn, stdOut, stdErr;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct SECURITY_ATTRIBUTES {
    public int nLength;
    public IntPtr securityDescriptor;
    [MarshalAs(UnmanagedType.Bool)]
    public bool inherit;
  }
  public struct Started {
    public IntPtr process;
    public IntPtr thread;
    public int pid;
    public int error;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION { public IntPtr process, thread; public int pid, tid; }
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit,
    uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern bool TerminateProcess(IntPtr handle, uint code);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool GetExitCodeProcess(IntPtr process, out uint code);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern IntPtr CreateFileW(string name, uint access, uint share, ref SECURITY_ATTRIBUTES sa,
    uint disposition, uint flags, IntPtr template);
  public static bool Exited(IntPtr process) {
    if (process == IntPtr.Zero) return true;
    uint code;
    if (!GetExitCodeProcess(process, out code)) return true;
    return code != 259;
  }
  public static void End(IntPtr process, IntPtr thread, bool kill) {
    if (kill && process != IntPtr.Zero) TerminateProcess(process, 1);
    if (thread != IntPtr.Zero) CloseHandle(thread);
    if (process != IntPtr.Zero) CloseHandle(process);
  }
  public static IntPtr EnvironmentBlock(IDictionary env) {
    var keys = new System.Collections.Generic.List<string>();
    foreach (DictionaryEntry entry in env) keys.Add((string)entry.Key);
    keys.Sort(StringComparer.OrdinalIgnoreCase);
    var block = new StringBuilder();
    foreach (var key in keys) block.Append(key).Append('=').Append(env[key]).Append('\0');
    block.Append('\0');
    return Marshal.StringToHGlobalUni(block.ToString());
  }
  public static void FreeBlock(IntPtr block) { if (block != IntPtr.Zero) Marshal.FreeHGlobal(block); }
  public static IntPtr OpenNul() {
    var sa = new SECURITY_ATTRIBUTES();
    sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES));
    sa.inherit = true;
    var handle = CreateFileW("NUL", 0x40000000, 3, ref sa, 3, 0, IntPtr.Zero);
    if (handle == new IntPtr(-1)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    return handle;
  }
  public static Started Start(string application, string commandLine, IntPtr environment,
      IntPtr stdinRead, IntPtr stdoutWrite, IntPtr stderrWrite) {
    var si = new STARTUPINFO();
    si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
    si.flags = 0x100;
    si.stdIn = stdinRead;
    si.stdOut = stdoutWrite;
    si.stdErr = stderrWrite;
    var command = new StringBuilder(32768);
    command.Append(commandLine);
    PROCESS_INFORMATION pi;
    var started = new Started();
    // Unicode environment, detached from this console, new process group.
    // No breakaway flag: the helper is already outside the killing job.
    uint flags = 0x00000400 | 0x00000008 | 0x00000200;
    if (!CreateProcessW(application, command, IntPtr.Zero, IntPtr.Zero, true, flags, environment, null, ref si, out pi)) {
      started.error = Marshal.GetLastWin32Error();
      return started;
    }
    started.process = pi.process;
    started.thread = pi.thread;
    started.pid = pi.pid;
    return started;
  }
}
"@
}

function Stopped([string]$line) {
  return [pscustomobject]@{ line = $line; process = [IntPtr]::Zero; thread = [IntPtr]::Zero; running = $false }
}

function Start-RelayProcess([string]$command, [string[]]$argList, $envMap, [string]$payloadJson,
    [int]$readyMs, [int64]$deadlineAt) {
  $commandLine = (@(ConvertTo-WinArg $command) + @($argList | ForEach-Object { ConvertTo-WinArg $_ })) -join " "
  if ($commandLine.Length -gt 30000) { return Stopped (Failure "could not start") }
  $stdinServer = $null
  $stdoutServer = $null
  $envBlock = [IntPtr]::Zero
  $nul = [IntPtr]::Zero
  $started = $null
  # Success hands the process back. Every other exit kills it here.
  $release = $true
  try {
    $stdinServer = New-Object System.IO.Pipes.AnonymousPipeServerStream(
      [System.IO.Pipes.PipeDirection]::Out, [System.IO.HandleInheritability]::Inheritable)
    $stdoutServer = New-Object System.IO.Pipes.AnonymousPipeServerStream(
      [System.IO.Pipes.PipeDirection]::In, [System.IO.HandleInheritability]::Inheritable)
    $nul = [AccRelaySpawn]::OpenNul()
    $envBlock = [AccRelaySpawn]::EnvironmentBlock($envMap)
    $started = [AccRelaySpawn]::Start($command, $commandLine, $envBlock,
      $stdinServer.ClientSafePipeHandle.DangerousGetHandle(),
      $stdoutServer.ClientSafePipeHandle.DangerousGetHandle(), $nul)
    if ($started.error -ne 0 -or $started.process -eq [IntPtr]::Zero) { return Stopped (Failure "could not start") }
    $stdinServer.ClientSafePipeHandle.Dispose()
    $stdoutServer.ClientSafePipeHandle.Dispose()
    try {
      $payloadBytes = [Text.Encoding]::UTF8.GetBytes($payloadJson)
      $stdinServer.Write($payloadBytes, 0, $payloadBytes.Length)
      $stdinServer.Flush()
    } catch {
      return Stopped (Failure "the relay closed its input before reading it")
    } finally {
      if ($stdinServer) { $stdinServer.Dispose(); $stdinServer = $null }
    }
    # Leave the last second of the one deadline for the caller to accept the ready line.
    $left = [Math]::Min($readyMs, (Get-Remaining $deadlineAt) - 1000)
    if ($left -lt 1) { return Stopped (Failure "could not start") }
    $read = Read-ReadyLine $stdoutServer $left
    if ($read.Kind -eq "line") {
      $text = $read.Text.Trim()
      if (-not $text.StartsWith("{")) { return Stopped (Failure "unreadable ready line") }
      try { $parsed = $text | ConvertFrom-Json } catch { return Stopped (Failure "unreadable ready line") }
      if ($parsed.ok -ne $true) { return Stopped $text }
      $release = $false
      return [pscustomobject]@{ line = $text; process = $started.process; thread = $started.thread; running = $true }
    }
    if ($read.Kind -eq "eof" -or [AccRelaySpawn]::Exited($started.process)) {
      return Stopped (Failure "the relay exited before it was ready")
    }
    return Stopped (Failure (Format-ReadyReason $readyMs))
  } finally {
    if ($release -and $null -ne $started) { [AccRelaySpawn]::End($started.process, $started.thread, $true) }
    [AccRelaySpawn]::FreeBlock($envBlock)
    if ($nul -ne [IntPtr]::Zero) { [AccRelaySpawn]::CloseHandle($nul) | Out-Null }
    if ($stdinServer) { $stdinServer.Dispose() }
    if ($stdoutServer) { $stdoutServer.Dispose() }
  }
}

function New-BootPipe([string]$pipeName) {
  $security = New-Object System.IO.Pipes.PipeSecurity
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $rule = New-Object System.IO.Pipes.PipeAccessRule(
    $sid, [System.IO.Pipes.PipeAccessRights]::FullControl, [Security.AccessControl.AccessControlType]::Allow)
  $security.AddAccessRule($rule)
  return New-Object System.IO.Pipes.NamedPipeServerStream(
    $pipeName,
    [System.IO.Pipes.PipeDirection]::InOut,
    1,
    [System.IO.Pipes.PipeTransmissionMode]::Byte,
    [System.IO.Pipes.PipeOptions]::Asynchronous,
    65536,
    65536,
    $security)
}

function Start-ViaWmi([string]$rawRequest, [int64]$deadlineAt) {
  $bytes = New-Object byte[] 16
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $pipeName = "acc-boot-" + (([BitConverter]::ToString($bytes)) -replace "-", "").ToLowerInvariant()
  $pipe = New-BootPipe $pipeName
  try {
    $wait = $pipe.BeginWaitForConnection($null, $null)
    $powershell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
    $commandLine = @(
      (ConvertTo-WinArg $powershell),
      "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-File",
      (ConvertTo-WinArg $PSCommandPath),
      "-Helper", "-Pipe", $pipeName, "-ServerPid", $PID, "-DeadlineAt", $deadlineAt
    ) -join " "
    # Not a service. WMI creates the helper outside the caller's job, which a
    # nested kill-on-close job would otherwise take with it when the command ends.
    $created = ([wmiclass]"\\.\root\cimv2:Win32_Process").Create($commandLine)
    if ($created.ReturnValue -ne 0) { throw "wmi $($created.ReturnValue)" }
    $helperPid = [int]$created.ProcessId
    $left = Get-Remaining $deadlineAt
    if ($helperPid -le 0 -or $left -lt 1 -or -not $wait.AsyncWaitHandle.WaitOne($left)) {
      throw "helper did not connect"
    }
    $pipe.EndWaitForConnection($wait)
    Initialize-PipePeer
    # The request carries the endpoint. Only the helper just created may read it.
    $clientPid = [AccPipePeer]::ClientPid($pipe.SafePipeHandle.DangerousGetHandle())
    if ($clientPid -ne $helperPid) { throw "unexpected client" }
    Write-Frame $pipe $rawRequest
    $line = Read-Frame $pipe (Get-Remaining $deadlineAt)
    $parsed = $line | ConvertFrom-Json
    if ($parsed.ok -eq $true) { Write-Frame $pipe '{"ack":true}' }
    return $line
  } finally {
    $pipe.Dispose()
  }
}

function Invoke-Helper([string]$PipeName, [int]$ExpectedServer, [int64]$deadlineAt) {
  if ($PipeName -notmatch "^acc-boot-[0-9a-f]{32}$" -or $ExpectedServer -le 0) { return }
  $left = Get-Remaining $deadlineAt
  if ($left -lt 1) { return }
  Initialize-PipePeer
  $client = New-Object System.IO.Pipes.NamedPipeClientStream ".", $PipeName, ([System.IO.Pipes.PipeDirection]::InOut)
  try { $client.Connect($left) } catch { return }
  try {
    # A replacement server that took the name after the caller exited must not
    # choose the command. Read nothing from it.
    $server = [AccPipePeer]::ServerPid($client.SafePipeHandle.DangerousGetHandle())
    if ($server -ne $ExpectedServer) { return }
    $raw = Read-Frame $client (Get-Remaining $deadlineAt)
    Initialize-SpawnType
    $request = $raw | ConvertFrom-Json
    $readyMs = 10000
    if ([int]$request.readyMs -gt 0) { $readyMs = [Math]::Min([int]$request.readyMs, 60000) }
    $argList = @()
    if ($null -ne $request.args) { $argList = @($request.args | ForEach-Object { [string]$_ }) }
    $held = Start-RelayProcess ([string]$request.command) $argList (ConvertTo-EnvMap $request.env) `
      ([string]$request.payloadJson) $readyMs $deadlineAt
    if ($held.running) {
      $released = $false
      try {
        Write-Frame $client $held.line
        $ack = Read-Frame $client (Get-Remaining $deadlineAt)
        if ($ack -eq '{"ack":true}') {
          [AccRelaySpawn]::End($held.process, $held.thread, $false)
          $released = $true
        }
      } catch {}
      if (-not $released) { [AccRelaySpawn]::End($held.process, $held.thread, $true) }
    } else {
      try { Write-Frame $client $held.line } catch {}
    }
  } catch {
    try { Write-Frame $client (Failure "could not start") } catch {}
  } finally {
    $client.Dispose()
  }
}

if ($Helper) {
  Invoke-Helper $Pipe $ServerPid $DeadlineAt
  exit 0
}

try {
  [Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
  $raw = [Console]::In.ReadToEnd()
  if ([string]::IsNullOrWhiteSpace($raw)) { throw "empty request" }
  $request = $raw | ConvertFrom-Json
  $line = Start-ViaWmi $raw ([int64]$request.deadlineAt)
  if ([string]::IsNullOrWhiteSpace($line)) { throw "empty ready line" }
  Emit $line.Trim()
} catch {
  Emit '{"ok":false,"reason":"could not start"}'
}
exit 0
