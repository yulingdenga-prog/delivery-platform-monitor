# 外卖平台监控

**Windows · v0.3.18**

一个面向多门店的外卖经营工作台。它在同一窗口打开美团外卖、淘宝闪购和京东外卖的商家后台，读取订单页面，保存本地记录，并生成订单与毛利表。

## 软件截图

截图来自 Electron 客户端。门店、订单和金额均为演示数据。

![一键采集页面，显示三个平台的采集状态](docs/screenshots/collection.png)

![订单与毛利页面，显示商品金额和成本](docs/screenshots/orders.png)

![每日汇总页面，显示订单文件预览和导出入口](docs/screenshots/reports.png)

![账号选择界面，显示同一平台下两个演示账号](docs/screenshots/sign-in.png)

## Windows 安装

[下载 Windows x64 安装包](https://github.com/yulingdenga-prog/delivery-platform-monitor/releases/download/v0.3.18/delivery-platform-monitor-0.3.18-win-x64-setup.exe)

使用有仓库访问权限的 GitHub 账号下载 `.exe`。双击后选择安装位置，完成后从桌面或开始菜单打开「外卖平台监控」。安装包已包含运行环境。

## 从源码运行

在 Windows x64 安装 **Node.js 24 或更新版本**以及 npm。在项目目录打开 PowerShell，执行以下命令。

```powershell
npm ci
npm start
```

## 使用说明

1. 把鼠标移到窗口左边展开侧栏，也可以点左上角菜单按钮。常用时可点「固定侧栏」。
2. 在「门店与登录」添加品牌和门店。从侧栏分别进入有权限的商家后台，完成登录，并确认实际显示的门店名称。不同门店和平台各自保存本机登录状态。
3. 在支持的登录页完成登录后，可选择保存账号。再次打开同一门店的同一平台登录页时，可从已存账号中选择并填入，由你确认登录。保存的账号由系统加密，可在「门店与登录」移除。
4. 只采集一个平台时，进入对应的订单页，再点「采集今日订单」。要采集同一门店的多个平台，在「一键采集」选择日期，核对各平台店名，再开始采集。遇到登录过期或页面验证时，在对应平台完成操作后重试。
5. 在「商品成本设置」为品牌录入商品名称、规格、每件成本和生效日期。打开「订单与毛利」核对订单、预计收入、商品成本和毛利。成本或金额缺失时，查看该行提示并补齐。
6. 打开「每日汇总」，点文件名预览订单表。勾选需要的文件，再点「导出汇总 XLS」。在「设置」可更改表格和汇总的保存位置。

软件读取商家页面可见的订单信息。平台调整页面或筛选口径后，先核对采集订单数、待补字段和报表日期。

## 测试与打包

```powershell
npm test
npm run installer:win
```

安装包生成在 `release/`，文件名为 `delivery-platform-monitor-0.3.18-win-x64-setup.exe`。

首次运行从空白配置开始，登录状态、门店信息、订单和成本保存在本机。常规数据目录为 `%APPDATA%\DeliveryPlatformMonitor`。便携部署可在可执行文件旁创建 `DeliveryPlatformMonitor-data` 文件夹。仓库中的示例仅供测试和截图。

[第三方来源](THIRD_PARTY_NOTICES.md)
