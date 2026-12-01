/**
 * C# source of Explorer's folder window, compiled by PowerShell (`Add-Type`) when a folder is
 * picked on Windows. The .NET Framework's own `FolderBrowserDialog` is the old tree window that
 * picks one folder; this is the window File Explorer uses (`IFileOpenDialog` with
 * `FOS_PICKFOLDERS`). The interfaces list every method in the order Windows declares them: COM
 * finds a method by its position. Written for the C# 5 compiler Windows PowerShell ships with.
 */
export const FOLDER_WINDOW_SOURCE = `
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace Ccg {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")]
  class FileOpenDialogClass { }

  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IShellItem psi, uint hint, out int piOrder);
  }

  [ComImport, Guid("B63EA76D-1F85-456F-A19C-48159EFA858B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemArray {
    void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppvOut);
    void GetPropertyStore(int flags, ref Guid riid, out IntPtr ppv);
    void GetPropertyDescriptionList(IntPtr keyType, ref Guid riid, out IntPtr ppv);
    void GetAttributes(int dwAttribFlags, uint sfgaoMask, out uint psfgaoAttribs);
    void GetCount(out uint pdwNumItems);
    void GetItemAt(uint dwIndex, out IShellItem ppsi);
    void EnumItems(out IntPtr ppenumShellItems);
  }

  [ComImport, Guid("d57c7288-d4ad-4768-be02-9d969532d960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IShellItem psi);
    void SetFolder(IShellItem psi);
    void GetFolder(out IShellItem ppsi);
    void GetCurrentSelection(out IShellItem ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IShellItem ppsi);
    void AddPlace(IShellItem psi, int fdap);
    void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
    void Close(int hr);
    void SetClientGuid(ref Guid guid);
    void ClearClientData();
    void SetFilter(IntPtr pFilter);
    void GetResults(out IShellItemArray ppenum);
    void GetSelectedItems(out IShellItemArray ppsai);
  }

  public static class FolderWindow {
    const uint FOS_PICKFOLDERS = 0x20;
    const uint FOS_FORCEFILESYSTEM = 0x40;
    const uint FOS_ALLOWMULTISELECT = 0x200;
    const uint SIGDN_FILESYSPATH = 0x80058000;
    const int CANCELLED = unchecked((int)0x800704C7);

    public static string[] Show(IntPtr owner, bool multiple, string title) {
      IFileOpenDialog dialog = (IFileOpenDialog)new FileOpenDialogClass();
      uint options;
      dialog.GetOptions(out options);
      options |= FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM;
      if (multiple) options |= FOS_ALLOWMULTISELECT;
      dialog.SetOptions(options);
      dialog.SetTitle(title);
      int result = dialog.Show(owner);
      if (result == CANCELLED) return new string[0];
      Marshal.ThrowExceptionForHR(result);
      IShellItemArray items;
      dialog.GetResults(out items);
      uint count;
      items.GetCount(out count);
      List<string> paths = new List<string>();
      for (uint i = 0; i < count; i++) {
        IShellItem item;
        items.GetItemAt(i, out item);
        string path;
        item.GetDisplayName(SIGDN_FILESYSPATH, out path);
        paths.Add(path);
      }
      return paths.ToArray();
    }
  }
}
`;
