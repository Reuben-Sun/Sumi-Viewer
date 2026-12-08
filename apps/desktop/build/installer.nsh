; Sumi Viewer — Windows Shell 扩展（缩略图 / 预览窗格 / 属性）注册脚本
; 全部写 HKCU\Software\Classes，无需管理员权限；卸载时删除。
; 设计文档 §7.2：Explorer 通过 ShellEx 接口 GUID 找到 CLSID，再由 CLSID 找到 DLL。

!macro customInstall
  ; 按本机 CPU 选择 DLL：资源管理器是原生进程，只能加载同架构的 DLL。
  ; 注意不能用 ${RunningX64}：安装器本身是 32 位，它等价于“是否在 WoW64 下运行”，
  ; 在 ARM64 Windows 上同样为真，会给 ARM 机器装上 x64 DLL（加载失败、没有缩略图）。
  ${If} ${IsNativeARM64}
    StrCpy $0 "$INSTDIR\resources\shell-ext\mcomic_shell-arm64.dll"
  ${Else}
    StrCpy $0 "$INSTDIR\resources\shell-ext\mcomic_shell-x64.dll"
  ${EndIf}
  ${IfNot} ${FileExists} "$0"
    StrCpy $0 "$INSTDIR\resources\shell-ext\mcomic_shell-x64.dll"
  ${EndIf}

  ; 三个 COM 类（缩略图 / 预览 / 属性）共用同一个 DLL
  !insertmacro REG_CLSID "{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D701}" "$0"
  !insertmacro REG_CLSID "{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D702}" "$0"
  !insertmacro REG_CLSID "{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D703}" "$0"

  ; 关联 ShellEx 接口
  WriteRegStr HKCU "Software\Classes\.mcomic\ShellEx" "{E357FCCD-A995-4576-B01F-234630154E96}" "{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D701}"
  WriteRegStr HKCU "Software\Classes\.mcomic\ShellEx" "{8895B1C6-B41F-4C1C-A562-0D564250836F}" "{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D702}"
  WriteRegStr HKCU "Software\Classes\.mcomic\ShellEx" "{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}" "{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D703}"

  ; 类型描述与内容类型（让 Explorer 的“类型”列与搜索正常）
  WriteRegStr HKCU "Software\Classes\MComic.Document" "" "MCOMIC 漫画"
  WriteRegStr HKCU "Software\Classes\.mcomic" "PerceivedType" "document"
  WriteRegStr HKCU "Software\Classes\.mcomic" "Content Type" "image/x-mcomic"

  ; 通知 Explorer 关联/处理器变化
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\CLSID\{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D701}"
  DeleteRegKey HKCU "Software\Classes\CLSID\{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D702}"
  DeleteRegKey HKCU "Software\Classes\CLSID\{9D2B7C31-4A55-4F0E-9F8E-51B0C2A3D703}"
  DeleteRegKey HKCU "Software\Classes\.mcomic\ShellEx"
  DeleteRegValue HKCU "Software\Classes\.mcomic" "PerceivedType"
  DeleteRegValue HKCU "Software\Classes\.mcomic" "Content Type"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro REG_CLSID CLSID DLL
  WriteRegStr HKCU "Software\Classes\CLSID\${CLSID}" "" "MCOMIC Shell Extension"
  WriteRegStr HKCU "Software\Classes\CLSID\${CLSID}\InprocServer32" "" "${DLL}"
  WriteRegStr HKCU "Software\Classes\CLSID\${CLSID}\InprocServer32" "ThreadingModel" "Apartment"
!macroend
